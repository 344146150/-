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
    if ($('addRecipeRow')) $('addRecipeRow').addEventListener('click', function () { addRecipeRow(); });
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
    showHint('可从小菜园自动补全原材料名称。', false);
  }

  function addRecipeRow(value) {
    ensureWriteForm();
    const rows = $('recipeRows');
    if (!rows) return;
    const row = document.createElement('div');
    row.className = 'recipe-row w1-recipe-row';
    row.innerHTML = '<input class="recipe-name" data-food aria-label="原料名称" placeholder="原料名称" autocomplete="off">' +
      '<button class="recipe-remove" type="button" aria-label="移除此原料">×</button>';
    const nameInput = row.querySelector('.recipe-name');
    if (value) nameInput.value = value.name || '';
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
          name: row.querySelector('.recipe-name').value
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
      rows: Array.from($('recipeRows').querySelectorAll('.recipe-row')).map(function (row) {
        return {
          name: row.querySelector('.recipe-name').value
        };
      })
    };
  }

  async function saveRecipe(event) {
    event.preventDefault();
    const input = collectFormInput();
    const id = editingRecipeId;
    const result = await HCF.views.thumbnail.save(event.target,model => HCF.domain.recipes.upsert(model,input,id));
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
