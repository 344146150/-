(function (HCF) {
  'use strict';
  const keys = ['1','2','3','back', '4','5','6','clear', '7','8','9','cancel', '.','0','00','done'];
  const labels = {back:'退格',clear:'清空',cancel:'取消',done:'完成'};
  const back = '<svg width="29" height="24" viewBox="0 0 29 24" aria-hidden="true"><path d="M10 3H25Q27 3 27 5V19Q27 21 25 21H10L2 12Z" fill="currentColor"/><path d="M13 8L21 16M21 8L13 16" fill="none" stroke="white" stroke-width="2.4" stroke-linecap="round"/></svg>';

  function open(input) {
    const title = input.dataset.padTitle || (input.dataset.ingName ? input.dataset.ingName + ' · 本次用量' : input.dataset.pad);
    const unit = input.dataset.ingUnit || input.form?.elements.unit?.value ||
      (title.includes('热量') ? 'kcal' : /重量|克重/.test(title) ? '克' : '');
    const dialog = HCF.app.sheet(title,
      '<div class="pad-readout"><output aria-live="polite"></output><span></span></div>' +
      '<div class="pad-keys">' + keys.map(key =>
        '<button type="button" data-key="' + key + '" aria-label="' + (labels[key] || key) + '">' +
          (key === 'back' ? back : labels[key] || key) + '</button>'
      ).join('') + '</div>');
    dialog.classList.add('number-pad');
    const output = dialog.querySelector('output');
    const note = dialog.querySelector('.pad-readout span');
    let text = input.value;
    let replace = Boolean(text);
    function paint() {
      output.textContent = text || '未填';
      output.classList.toggle('selected', replace);
      output.classList.toggle('empty', !text);
      note.textContent = unit;
    }
    function press(key) {
      if (key === 'cancel') return dialog.close();
      if (key === 'done') {
        const value = text.replace(/\.$/, '');
        if (value && (Number(value) > 999999 || Number(value) < Number(input.min || 0))) {
          note.textContent = '范围 ' + (input.min || '0') + ' ～ 999999';
          return;
        }
        dialog.close();
        if (input.value !== value) {
          input.value = value;
          input.dispatchEvent(new Event('input', {bubbles:true}));
          input.dispatchEvent(new Event('change', {bubbles:true}));
        }
        return;
      }
      if (key === 'back') text = text.slice(0,-1);
      else if (key === 'clear') text = '';
      else {
        let next = ((replace ? '' : text) + key).replace(/^0+(?=\d)/, '');
        if (next === '.') next = '0.';
        if (!/^\d{1,6}(\.\d{0,3})?$/.test(next)) return;
        text = next;
      }
      replace = false;
      paint();
    }
    paint();
    dialog.querySelector('.pad-keys').onclick = event => {
      const button = event.target.closest('[data-key]');
      if (button) press(button.dataset.key);
    };
    dialog.onkeydown = event => {
      const key = {Backspace:'back',Delete:'clear'}[event.key] || event.key;
      if (keys.includes(key)) {
        event.preventDefault();
        press(key);
      }
    };
  }

  HCF.registerModule('views.keypad', {open});
})(window.HCF);
