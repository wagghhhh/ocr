(function () {
  'use strict';
  const SW = window.SW;
  const { h, icon } = SW;

  /** iOS-style segmented control. */
  SW.segmented = function segmented(options, value, onChange, columnWidth) {
    const el = h('div', { class: 'segmented', role: 'group', style: columnWidth ? { '--seg-col': columnWidth + 'px' } : null });
    for (const option of options) {
      el.append(
        h('button', {
          type: 'button',
          'aria-pressed': String(option.id === value),
          text: option.label,
          onclick: (event) => {
            const button = event.currentTarget;
            if (option.id === value) return;
            for (const b of el.children) b.setAttribute('aria-pressed', String(b === button));
            onChange(option.id);
          },
        })
      );
    }
    return el;
  };

  SW.switchControl = function switchControl(checked, onChange, label) {
    return h('button', {
      class: 'switch',
      type: 'button',
      role: 'switch',
      'aria-checked': String(Boolean(checked)),
      'aria-label': label || '开关',
      'data-hint': label || '开关',
      onclick: (event) => {
        const el = event.currentTarget;
        const next = el.getAttribute('aria-checked') !== 'true';
        el.setAttribute('aria-checked', String(next));
        onChange(next);
      },
    });
  };

  /**
   * Inline picker. Instead of a popup list that floats over the page, the
   * options expand in the normal flow, so nothing ever covers other content.
   *
   * @param {object} config
   * @param {Array<{id: string, label: string}>} [config.options]
   * @param {Array<{label: string, options: Array}>} [config.groups]
   */
  const openPickers = new Set();
  SW.closePickers = function closePickers() {
    for (const picker of [...openPickers]) picker.close();
  };

  SW.picker = function picker(config) {
    const groups = config.groups || [{ label: null, options: config.options || [] }];
    const known = groups.some((g) => g.options.some((o) => o.id === config.value));
    const allGroups = known ? groups : [{ label: groups[0].label, options: [{ id: config.value, label: String(config.value) + '（未安装）' }].concat(groups[0].options) }].concat(groups.slice(1));
    const all = allGroups.flatMap((g) => g.options);
    let current = config.value;
    let open = false;

    const label = h('span', { class: 'picker-label' });
    const button = h('button', {
      class: 'picker',
      type: 'button',
      'aria-haspopup': 'listbox',
      'aria-expanded': 'false',
      'aria-label': config.ariaLabel || '选择',
      'data-hint': config.ariaLabel || '选择',
    }, label, h('span', { class: 'picker-chevron' }, icon('chevronDown', 16)));
    const list = h('div', { class: 'picker-list', role: 'listbox', hidden: true, 'aria-label': config.ariaLabel || '选项' });

    const paint = () => {
      const found = all.find((o) => o.id === current);
      label.textContent = found ? found.label : String(current);
    };

    const close = (refocus) => {
      if (!open) return;
      open = false;
      openPickers.delete(api);
      list.hidden = true;
      button.setAttribute('aria-expanded', 'false');
      if (refocus) button.focus();
    };

    const select = (id) => {
      current = id;
      paint();
      close(true);
      config.onChange(id);
    };

    const renderList = () => {
      list.replaceChildren();
      const addOption = (option) => {
        list.append(h('button', {
          class: 'picker-option',
          type: 'button',
          role: 'option',
          'aria-selected': String(option.id === current),
          onclick: () => select(option.id),
        }, h('span', { class: 'picker-option-label', text: option.label }), option.id === current ? icon('check', 16) : null));
      };
      for (const group of allGroups) {
        if (group.label) list.append(h('div', { class: 'picker-group', text: group.label }));
        for (const option of group.options) addOption(option);
      }
    };

    const openList = () => {
      for (const other of [...openPickers]) other.close();
      open = true;
      openPickers.add(api);
      renderList();
      list.hidden = false;
      button.setAttribute('aria-expanded', 'true');
      const selected = list.querySelector('[aria-selected="true"]');
      if (selected) selected.scrollIntoView({ block: 'nearest' });
    };

    button.addEventListener('click', () => (open ? close() : openList()));
    button.addEventListener('keydown', (event) => {
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        openList();
        const options = [...list.querySelectorAll('.picker-option')];
        const selected = list.querySelector('[aria-selected="true"]');
        const index = Math.max(0, options.indexOf(selected));
        const next = event.key === 'ArrowDown' ? Math.min(options.length - 1, index + 1) : Math.max(0, index - 1);
        options[next].focus();
      }
    });
    list.addEventListener('keydown', (event) => {
      const options = [...list.querySelectorAll('.picker-option')];
      const index = options.indexOf(document.activeElement);
      if (event.key === 'ArrowDown') {
        event.preventDefault();
        options[Math.min(options.length - 1, index + 1)].focus();
      } else if (event.key === 'ArrowUp') {
        event.preventDefault();
        options[Math.max(0, index - 1)].focus();
      } else if (event.key === 'Escape') {
        event.preventDefault();
        close(true);
      }
    });

    paint();
    const api = {
      el: button,
      list,
      close,
      mount(host, className) {
        if (className) list.classList.add(className);
        host.append(list);
      },
      get value() { return current; },
    };
    return api;
  };

  /**
   * Inline combobox: a free-text input with a suggestion list that expands in the
   * normal flow, like the picker. No native popup, so it always matches the page.
   */
  SW.combobox = function combobox(config) {
    const input = SW.input({
      value: config.value || '',
      placeholder: config.placeholder || '',
      'aria-label': config.ariaLabel || '输入',
      'aria-autocomplete': 'list',
      'aria-expanded': 'false',
    });
    const toggle = h('button', { class: 'combo-toggle', type: 'button', tabindex: '-1', 'aria-label': '展开列表', 'data-hint': '展开列表' }, icon('chevronDown', 16));
    const el = h('div', { class: 'combo' }, input, toggle);
    const list = h('div', { class: 'picker-list combo-list', role: 'listbox', hidden: true, 'aria-label': config.ariaLabel || '选项' });
    let options = [];
    let open = false;

    const close = (refocus) => {
      if (!open) return;
      open = false;
      openPickers.delete(api);
      list.hidden = true;
      input.setAttribute('aria-expanded', 'false');
      if (refocus) input.focus();
    };

    const render = (filter) => {
      list.replaceChildren();
      const needle = filter ? input.value.trim().toLowerCase() : '';
      const shown = needle ? options.filter((name) => name.toLowerCase().includes(needle)) : options;
      if (!shown.length) {
        list.append(h('div', { class: 'picker-empty', text: options.length ? '没有匹配的项' : '还没有可选项，点「获取模型」后在这里选择' }));
        return;
      }
      for (const name of shown) {
        list.append(h('button', {
          class: 'picker-option',
          type: 'button',
          role: 'option',
          'aria-selected': String(name === input.value),
          onclick: () => {
            input.value = name;
            close(true);
            config.onChange(name);
          },
        }, h('span', { class: 'picker-option-label', text: name }), name === input.value ? icon('check', 16) : null));
      }
    };

    const openList = (filter) => {
      for (const other of [...openPickers]) other.close();
      open = true;
      openPickers.add(api);
      render(filter);
      list.hidden = false;
      input.setAttribute('aria-expanded', 'true');
      const selected = list.querySelector('[aria-selected="true"]');
      if (selected) selected.scrollIntoView({ block: 'nearest' });
    };

    const move = (event) => {
      const items = [...list.querySelectorAll('.picker-option')];
      if (!items.length) return;
      const index = items.indexOf(document.activeElement);
      const next = event.key === 'ArrowDown' ? Math.min(items.length - 1, index + 1) : Math.max(0, index - 1);
      items[next].focus();
    };

    input.addEventListener('click', () => openList(false));
    toggle.addEventListener('click', () => (open ? close() : openList(false)));
    input.addEventListener('input', () => {
      config.onChange(input.value);
      if (open) render(true);
    });
    input.addEventListener('keydown', (event) => {
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        if (!open) openList(false);
        else move(event);
      } else if (event.key === 'Escape' && open) {
        event.preventDefault();
        close();
      } else if (event.key === 'Enter' && open && document.activeElement === input) {
        close();
      }
    });
    list.addEventListener('keydown', (event) => {
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        move(event);
      } else if (event.key === 'Escape') {
        event.preventDefault();
        close(true);
      }
    });
    document.addEventListener('pointerdown', (event) => {
      if (open && !el.contains(event.target) && !list.contains(event.target)) close();
    });

    const api = {
      el,
      list,
      close,
      /** Replace the suggestions and show them. */
      setOptions(names) {
        options = names.slice();
        openList(false);
      },
      get value() { return input.value; },
    };
    return api;
  };

  /** A form row: fixed-width label column, control column, trailing actions column, optional help line. */
  SW.field = function field(label, control, help, trail) {
    const picker = control && control.el && control.list ? control : null;
    return h('div', { class: 'field' },
      h('div', { class: 'field-label', text: label }),
      h('div', { class: 'field-main' },
        h('div', { class: 'field-control' }, picker ? picker.el : control),
        picker ? picker.list : null,
        help ? h('p', { class: 'field-help' + (help.kind ? ' ' + help.kind : ''), text: help.text }) : null),
      trail ? h('div', { class: 'field-trail' }, trail) : null);
  };

  SW.input = function input(attrs) {
    return h('input', Object.assign({ class: 'input', type: 'text', spellcheck: 'false', autocomplete: 'off' }, attrs));
  };

  /**
   * Hotkey recorder. Click it, then press a key combination; the value is an
   * Electron accelerator such as "Ctrl+Alt+A".
   */
  SW.hotkeyInput = function hotkeyInput(value, onChange) {
    let current = value || '';
    let recording = false;
    const label = h('span', { class: 'kbd', text: current || '未设置' });
    const el = h('button', { class: 'hotkey', type: 'button', 'aria-label': '录制快捷键', 'data-hint': '录制快捷键' }, icon('key', 16), label);

    const MODIFIERS = ['Ctrl', 'Alt', 'Shift', 'Super'];
    const KEYMAP = { ' ': 'Space', ArrowUp: 'Up', ArrowDown: 'Down', ArrowLeft: 'Left', ArrowRight: 'Right', Enter: 'Enter', Tab: 'Tab', Backspace: 'Backspace', Delete: 'Delete', Insert: 'Insert', Home: 'Home', End: 'End', PageUp: 'PageUp', PageDown: 'PageDown' };

    function toAccelerator(event) {
      const mods = [];
      if (event.ctrlKey) mods.push('Ctrl');
      if (event.altKey) mods.push('Alt');
      if (event.shiftKey) mods.push('Shift');
      if (event.metaKey) mods.push('Super');
      const key = event.key;
      let code = null;
      if (MODIFIERS.includes(key)) return null;
      if (/^[a-zA-Z]$/.test(key)) code = key.toUpperCase();
      else if (/^[0-9]$/.test(key)) code = key;
      else if (/^F([1-9]|1[0-2])$/.test(key)) code = key;
      else if (KEYMAP[key]) code = KEYMAP[key];
      else if (/^Numpad\d$/.test(event.code)) code = 'num' + event.code.slice(-1);
      if (!code) return null;
      return { mods, code };
    }

    function stop() {
      recording = false;
      el.dataset.recording = 'false';
      label.textContent = current || '未设置';
    }

    el.addEventListener('click', () => {
      if (recording) {
        stop();
        return;
      }
      recording = true;
      el.dataset.recording = 'true';
      label.textContent = '按下组合键…';
    });
    el.addEventListener('keydown', (event) => {
      if (!recording) return;
      event.preventDefault();
      event.stopPropagation();
      if (event.key === 'Escape') {
        stop();
        return;
      }
      if (event.key === 'Backspace' || event.key === 'Delete') {
        current = '';
        stop();
        onChange('');
        return;
      }
      const combo = toAccelerator(event);
      if (!combo) return;
      if (!combo.mods.length) {
        label.textContent = '需要搭配 Ctrl / Alt / Shift';
        return;
      }
      current = combo.mods.concat(combo.code).join('+');
      stop();
      onChange(current);
    });
    el.addEventListener('blur', stop);

    return { el, get value() { return current; } };
  };

  /**
   * Inline folder browser. It expands inside the form (no dialog on top of the page).
   */
  SW.folderPicker = function folderPicker(startPath, onPick, onClose) {
    const pathInput = SW.input({ class: 'input input-mono', value: startPath || '', 'aria-label': '目录路径' });
    const list = h('div', { class: 'browser-list' });
    const el = h('div', { class: 'browser' },
      h('div', { class: 'browser-bar' },
        h('button', { class: 'btn btn-sm', type: 'button', onclick: () => load(parentOf(current)), text: '上一级' }),
        h('button', { class: 'btn btn-sm', type: 'button', onclick: () => load(pathInput.value.trim()), text: '转到' }),
        pathInput),
      list,
      h('div', { class: 'browser-foot' },
        h('button', { class: 'btn btn-primary btn-sm', type: 'button', onclick: () => onPick(current), text: '选择此目录' }),
        h('button', { class: 'btn btn-sm', type: 'button', onclick: onClose, text: '取消' })));

    let current = startPath || '';
    let parent = null;

    function parentOf(p) {
      if (!p) return null;
      const trimmed = p.replace(/[\\/]+$/, '');
      if (/^[A-Za-z]:$/.test(trimmed)) return null;
      const idx = Math.max(trimmed.lastIndexOf('\\'), trimmed.lastIndexOf('/'));
      if (idx <= 0) return null;
      const up = trimmed.slice(0, idx);
      return /^[A-Za-z]:$/.test(up) ? up + '\\' : up;
    }

    async function load(target) {
      const result = await window.sw.listDirs(target);
      current = result.path;
      parent = result.parent;
      pathInput.value = current;
      list.replaceChildren();
      if (result.missing) {
        list.append(h('div', { class: 'browser-empty', text: '此目录尚不存在，保存截图时会自动创建。' }));
        return;
      }
      if (!result.ok) {
        list.append(h('div', { class: 'browser-empty', text: '无法读取：' + result.error }));
        return;
      }
      if (!result.dirs.length) list.append(h('div', { class: 'browser-empty', text: '没有子目录' }));
      for (const name of result.dirs) {
        list.append(h('button', { class: 'browser-item', type: 'button', onclick: () => load(current.replace(/[\\/]+$/, '') + '\\' + name) }, icon('folder', 16), name));
      }
      list.scrollTop = 0;
    }

    pathInput.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') load(pathInput.value.trim());
    });

    load(startPath);
    return { el, load };
  };

  SW.emptyState = function emptyState(iconName, title, text) {
    return h('div', { class: 'empty' },
      h('div', { class: 'empty-icon' }, icon(iconName, 28)),
      h('div', { class: 'empty-title', text: title }),
      h('div', { class: 'empty-text', text: text }));
  };

  /** Icon button. Its label is announced to assistive tech and shown in the title bar on hover. */
  SW.iconButton = function iconButton(iconName, label, onClick) {
    return h('button', { class: 'icon-btn', type: 'button', 'aria-label': label, 'data-hint': label, onclick: onClick }, icon(iconName, 16));
  };
})();
