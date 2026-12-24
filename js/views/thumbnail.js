(function (HCF) {
  'use strict';
  const {files,store} = HCF;
  const {escapeHtml:esc} = store.util;

  customElements.define('dish-thumb',class extends HTMLElement {
    async connectedCallback() {
      try {
        const url = await files.getPhotoUrl(this.dataset.photo);
        if (!url) return;
        if (!this.isConnected || this.url) return files.revokePhotoUrl(url);
        this.url = url;
        const image = new Image();
        image.alt = '';
        image.src = url;
        this.replaceChildren(image);
      } catch (_) { /* Keep the original illustration when storage is unavailable. */ }
    }
    disconnectedCallback() {
      files.revokePhotoUrl(this.url);
      this.url = null;
    }
  });

  function art(recipe) {
    const fallback = HCF.views.home.foodArt(recipe?.art);
    return recipe?.coverPhotoId
      ? '<dish-thumb data-photo="' + esc(recipe.coverPhotoId) + '">' + fallback + '</dish-thumb>'
      : fallback;
  }

  function picker(host,recipe) {
    host.innerHTML = '<button type="button" class="thumb-picker" aria-label="选择菜品缩略图">' +
      '<span class="dish-photo"></span><span class="thumb-label"></span></button>' +
      '<input type="file" accept="image/*" hidden><button type="button" class="text-btn" data-clear-thumb>移除照片</button>';
    const input = host.querySelector('input');
    const clear = host.querySelector('[data-clear-thumb]');
    const tile = host.querySelector('.dish-photo');
    function show(file,removed) {
      host.file = file;
      host.removed = removed;
      const empty = !file && (removed || !recipe?.coverPhotoId);
      clear.hidden = empty;
      host.querySelector('.thumb-label').textContent = empty ? '＋ 添加照片' : '更换照片';
      tile.innerHTML = empty ? HCF.views.home.foodArt(recipe?.art) : art(recipe);
      if (!file) return;
      const image = new Image();
      const url = URL.createObjectURL(file);
      image.alt = '';
      image.onload = () => URL.revokeObjectURL(url);
      image.onerror = () => {
        URL.revokeObjectURL(url);
        if (!tile.contains(image)) return;
        show(null,false);
        HCF.app.toast('无法读取照片，请换一张图片');
      };
      image.src = url;
      tile.replaceChildren(image);
    }
    host.querySelector('.thumb-picker').onclick = () => input.click();
    clear.onclick = () => show(null,true);
    input.onchange = () => {
      const file = input.files[0];
      input.value = '';
      if (file) show(file,false);
    };
    show(null,false);
  }

  function discard(id) {
    const {recipes,batches} = store.get();
    if (id && !recipes.concat(batches).some(item => item.coverPhotoId === id))
      files.removePhoto(id).catch(() => HCF.app.toast('旧缩略图未能清理'));
  }

  async function save(form,edit) {
    const host = form.querySelector('.thumb-field');
    if (form.inert) return;
    const submit = form.querySelector('button[type=submit]');
    const label = submit.textContent;
    if (host.file) submit.textContent = '正在保存照片…';
    form.inert = true;
    let added;
    try {
      if (host.file) added = await files.savePhoto(host.file,{maxEdge:320,quality:0.82});
      if (!host.isConnected || form.closest('[data-closing],.sheet[aria-hidden=true]')) return;
      // Take the snapshot after compression so incoming kitchen edits survive the save.
      const next = store.util.clone(store.get());
      const result = edit(next);
      if (!result.ok) return result;
      const old = result.item.coverPhotoId;
      if (added || host.removed) result.item.coverPhotoId = added || null;
      if (!store.commitMeal(next)) return {ok:false,error:'保存失败，请检查存储空间'};
      if (old !== result.item.coverPhotoId) discard(old);
      host.file = null;
      return result;
    } catch (_) {
      return {ok:false,error:'保存失败，请检查照片和可用空间'};
    } finally {
      form.inert = false;
      submit.textContent = label;
      discard(added);
    }
  }

  HCF.registerModule('views.thumbnail',{art,picker,save,discard});
})(window.HCF);
