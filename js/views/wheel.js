(function (HCF) {
  'use strict';
  const height = 44;
  const wrap = (n, length) => ((n % length) + length) % length;

  function mount(host, {columns, value, defaultValue, disabled = false, onChange}) {
    const controller = new AbortController();
    const selected = Object.create(null);
    const controls = [];
    const listen = (node, event, fn) => node.addEventListener(event, fn, {signal:controller.signal});
    host.replaceChildren();
    host.classList.add('string-wheel');

    for (const {key, label, items, disabled: locked} of columns) {
      const track = document.createElement('div');
      const count = items.length;
      const fixed = disabled || locked || count < 2;
      const index = Math.max(0, items.indexOf(value?.[key] ?? defaultValue?.[key]));
      selected[key] = items[index] ?? '';
      track.className = 'wheel-column';
      track.tabIndex = fixed ? -1 : 0;
      track.setAttribute('role', 'spinbutton');
      track.setAttribute('aria-label', label);
      track.setAttribute('aria-valuemin', '0');
      track.setAttribute('aria-valuemax', Math.max(count - 1, 0));
      track.setAttribute('aria-disabled', String(Boolean(fixed)));
      host.append(track);
      const slots = Array.from({length:count > 1 ? 7 : 1}, () => {
        const item = document.createElement('span');
        item.setAttribute('aria-hidden', 'true');
        track.append(item);
        return item;
      });
      let position = index, target = index, frame = 0, pointer = null;
      function paint() {
        const center = Math.round(position);
        slots.forEach((slot, i) => {
          const n = center + i - (slots.length >> 1);
          const distance = Math.abs(n - position);
          const text = count ? items[wrap(n, count)] : '—';
          if (slot.textContent !== text) slot.textContent = text;
          slot.style.transform = 'translateY(' + ((n - position) * height) + 'px) scale(' + (1 - .105 * distance) + ')';
          slot.style.opacity = Math.max(0, 1 - distance * .395);
          slot.classList.toggle('current', center === n);
        });
      }
      function settle(notify) {
        cancelAnimationFrame(frame);
        position = target = count ? wrap(target, count) : 0;
        paint();
        track.setAttribute('aria-valuenow', position);
        track.setAttribute('aria-valuetext', items[position] ?? '');
        const next = items[position] ?? '';
        if (next !== selected[key]) {
          selected[key] = next;
          if (notify) onChange?.({...selected});
        }
      }
      controls.push({stop: () => cancelAnimationFrame(frame), finish: () => {
        if (pointer != null) target = Math.round(position);
        settle(true);
      }});
      settle(false);
      if (fixed) continue;

      // Snap to an integer row with a critically damped spring.
      function snap(to) {
        cancelAnimationFrame(frame);
        target = Math.round(to);
        const start = performance.now(), from = position;
        if (matchMedia('(prefers-reduced-motion: reduce)').matches) return settle(true);
        const tick = now => {
          const t = Math.max(0, (now - start) / 320);
          if (t >= 1) return settle(true);
          position = target + (from - target) * (1 + 8*t) * Math.exp(-8*t);
          paint();
          frame = requestAnimationFrame(tick);
        };
        frame = requestAnimationFrame(tick);
      }

      function coast(velocity) {
        if (Math.abs(velocity) < .003 || matchMedia('(prefers-reduced-motion: reduce)').matches) {
          return snap(position);
        }
        const start = performance.now(), from = position;
        const distance = Math.max(-10, Math.min(10, velocity * 125));
        target = Math.round(from + distance);
        const tick = now => {
          const remaining = Math.exp(-Math.max(0, now - start) / 125);
          position = from + distance * (1 - remaining);
          paint();
          if (Math.abs(distance) * remaining < .28) snap(target);
          else frame = requestAnimationFrame(tick);
        };
        frame = requestAnimationFrame(tick);
      }

      let y, startY, time, speed;
      listen(track, 'pointerdown', e => {
        if (pointer != null || e.button !== 0) return;
        cancelAnimationFrame(frame);
        pointer = e.pointerId;
        track.setPointerCapture(pointer);
        startY = y = e.clientY;
        time = e.timeStamp;
        speed = 0;
      });
      listen(track, 'pointermove', e => {
        if (e.pointerId !== pointer) return;
        const delta = (y - e.clientY) / height;
        const elapsed = Math.max(1, e.timeStamp - time);
        speed = .65 * delta / elapsed + .35 * speed;
        position += delta;
        y = e.clientY;
        time = e.timeStamp;
        paint();
      });
      listen(track, 'pointerup', e => {
        if (pointer !== e.pointerId) return;
        pointer = null;
        const tap = Math.abs(startY - e.clientY) < 4;
        if (tap) snap(position + (e.clientY - track.getBoundingClientRect().top) / height - 2.5);
        else coast(e.timeStamp - time > 85 ? 0 : speed);
      });
      listen(track, 'lostpointercapture', e => {
        if (pointer === e.pointerId) { pointer = null; snap(position); }
      });
      listen(track, 'keydown', e => {
        if (!['ArrowDown','ArrowUp'].includes(e.key)) return;
        e.preventDefault();
        snap(target + (e.key === 'ArrowDown' ? 1 : -1));
      });
      listen(track, 'wheel', e => {
        e.preventDefault();
        snap(target + Math.sign(e.deltaY));
      });
    }
    return {
      finish() { controls.forEach(control => control.finish()); return {...selected}; },
      destroy() { controller.abort(); controls.forEach(control => control.stop()); host.replaceChildren(); }
    };
  }
  function mountUnits(dialog, initial, onChange) {
    const items = [...new Set([...HCF.domain.recipes.COMMON_UNITS,
      ...HCF.domain.pantry.listUnits(HCF.store.get()), initial])];
    const picker = mount(dialog.querySelector('.unit-wheel'), {
      columns:[{key:'unit', label:'单位', items}], value:{unit:initial}, onChange
    });
    dialog.addEventListener('close', () => picker.destroy(), {once:true});
    return picker;
  }

  function chooseUnit(input) {
    const dialog = HCF.app.sheet('选择单位',
      '<div class="unit-wheel"></div><form><input hidden aria-label="自定义单位" placeholder="例如：袋、瓶、盒">' +
      '<div class="unit-actions"><button type="button" class="ghost-btn">自定义</button>' +
      '<button class="primary-btn">确定</button></div></form>');
    const picker = mountUnits(dialog, input.value || '克');
    const custom = dialog.querySelector('input');
    const toggle = dialog.querySelector('.ghost-btn');
    custom.maxLength = input.maxLength;
    toggle.onclick = () => {
      custom.setCustomValidity('');
      custom.hidden = !custom.hidden;
      dialog.querySelector('.unit-wheel').hidden = !custom.hidden;
      toggle.textContent = custom.hidden ? '自定义' : '返回滚轮';
      if (!custom.hidden) custom.focus();
    };
    custom.oninput = () => custom.setCustomValidity('');
    dialog.querySelector('form').onsubmit = e => {
      e.preventDefault();
      const unit = custom.hidden ? picker.finish().unit : custom.value.trim();
      if (!unit) {
        custom.setCustomValidity('请填写单位');
        return custom.reportValidity();
      }
      input.value = unit;
      input.dispatchEvent(new Event('change', {bubbles:true}));
      dialog.close();
    };
  }

  HCF.registerModule('views.wheel', {mountPicker: mount, mountUnits, chooseUnit});
})(window.HCF);
