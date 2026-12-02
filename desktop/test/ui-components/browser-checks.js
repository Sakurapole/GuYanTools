async function _verifySharedElements(tags) {
  const settle = () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  const check = (condition, label) => { if (!condition) throw new Error(label); window.uiChecks.push(label); };
  window.uiChecks = [];
  check(window.uiReady, 'published ESM loader loads under file://');
  const catalog = document.querySelector('#catalog');
  for (const tag of tags) {
    check(Boolean(customElements.get(tag)), `${tag} registered`);
    const section = document.createElement('section');
    const label = document.createElement('small'); label.textContent = tag;
    const element = document.createElement(tag);
    if (tag === 'gt-panel-header') element.heading = 'Title';
    if (tag === 'gt-tree-node-item') element.node = { id: 'sample', label: 'Folder', kind: 'folder' };
    if (tag === 'gt-tree') element.nodes = [{ id: 'sample', label: 'Folder', kind: 'folder' }];
    if (tag === 'gt-transfer-box') element.items = [{ key: 'a', label: 'First' }];
    if (tag === 'gt-tabs') element.items = [{ value: 'one', label: 'One' }];
    if (tag === 'gt-file-icon') element.name = 'settings.json';
    if (tag === 'gt-select') element.options = [{ value: 'one', label: 'One' }];
    if (tag === 'gt-transfer-box') section.style.gridColumn = 'span 2';
    if (tag === 'gt-card') element.textContent = 'Shared surface';
    if (tag === 'gt-empty-state' || tag === 'gt-state-card') { element.setAttribute('title', 'Ready'); element.setAttribute('description', 'Shared component'); }
    if (tag === 'gt-setting-row') element.label = 'Setting';
    if (tag === 'gt-icon-button') { element.textContent = '+'; element.setAttribute('aria-label', 'Add'); }
    if (tag === 'gt-disclosure') element.setAttribute('title', 'Details');
    if (tag === 'gt-scrollbar') element.innerHTML = '<div style="height:250px">Scroll area</div>';
    if (tag === 'gt-button' || tag === 'gt-link' || tag === 'gt-menu-item') element.textContent = 'Action';
    section.append(label, element); catalog.append(section);
  }
  await settle();
  for (const tag of tags) check(Boolean(catalog.querySelector(tag)?.shadowRoot), `${tag} hydrates`);

  const input = catalog.querySelector('gt-input'); input.autoCorrect = 'off'; input.spellCheck = false;
  await settle();
  check(input.shadowRoot.querySelector('input').getAttribute('spellcheck') === 'false', 'enumerated false attribute retained');

  const chip = catalog.querySelector('gt-tag-chip'); chip.label = 'Tag'; chip.removable = true;
  let removed = 0; chip.addEventListener('gt-remove', () => removed++); await settle();
  chip.shadowRoot.querySelector('button').click(); check(removed === 1, 'chip removal emits once');

  const button = catalog.querySelector('gt-button'); let clicked = 0; button.addEventListener('click', () => clicked++); button.click();
  check(clicked === 1, 'native custom button click remains callable');
  const slider = catalog.querySelector('gt-slider-field'); let slides = 0; slider.addEventListener('gt-change', () => slides++);
  const rangeInput = slider.shadowRoot.querySelector('gt-range').shadowRoot.querySelector('input'); rangeInput.value = '25'; rangeInput.dispatchEvent(new Event('input', { bubbles: true, composed: true })); await settle();
  check(slides === 1 && slider.value === 25, 'nested slider emits exactly one semantic change');
  const tabs = catalog.querySelector('gt-tabs'); tabs.items = [{ value: 'one', label: 'One' }, { value: 'disabled', label: 'Disabled', disabled: true }, { value: 'three', label: 'Three' }]; tabs.value = 'one'; await settle();
  tabs.shadowRoot.querySelector('button').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, composed: true })); await settle();
  check(tabs.value === 'three' && tabs.shadowRoot.querySelectorAll('button[tabindex="0"]').length === 1, 'tabs keyboard skips disabled items with one focus stop');
  const datetime = catalog.querySelector('gt-date-time-picker'); datetime.valueFormat = 'datetime-local'; datetime.value = '2026-11-13T14:25'; await settle();
  check(datetime.shadowRoot.querySelector('gt-date-picker').value === '2026-11-13' && datetime.shadowRoot.querySelector('gt-time-picker').value === '14:25', 'date-time picker follows external controlled value');

  const suggest = catalog.querySelector('gt-suggest-input'); suggest.suggestions = ['Alpha', 'Beta'];
  suggest.style.cssText = 'position:fixed;bottom:12px;right:8px;width:200px';
  await settle();
  const editable = suggest.shadowRoot.querySelector('input'); editable.focus();
  if (!document.hasFocus()) editable.dispatchEvent(new FocusEvent('focus'));
  await settle();
  let panel = document.querySelector('[data-gt-suggest-panel] [part="panel"]');
  check(Boolean(panel), 'suggestions use body portal');
  const bounds = panel.getBoundingClientRect();
  check(bounds.bottom <= innerHeight && bounds.right <= innerWidth && bounds.top >= 0, 'suggestion portal fits viewport edge');
  editable.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, composed: true }));
  editable.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, composed: true })); await settle();
  check(suggest.value === 'Beta', 'suggestion keyboard selection preserves value');
  check(!document.querySelector('[data-gt-suggest-panel]'), 'suggestion selection releases portal');
  suggest.style.cssText = '';

  const font = catalog.querySelector('gt-font-picker'); font.options = [{ label: 'Consolas', value: 'Consolas' }, { label: 'Arial', value: 'Arial' }]; font.value = 'Arial'; await settle();
  const fontInput = font.shadowRoot.querySelector('input'); fontInput.focus(); if (!document.hasFocus()) fontInput.dispatchEvent(new FocusEvent('focus')); fontInput.value = 'cons'; fontInput.dispatchEvent(new Event('input', { bubbles: true, composed: true })); await settle();
  check(document.querySelectorAll('[data-gt-font-panel] [part="option"]').length === 1, 'font filter searches real option labels');
  fontInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, composed: true })); await settle();
  check(font.value === 'Consolas', 'font keyboard selection commits option value');

  const tree = catalog.querySelector('gt-tree'); const node = { id: 'root', label: 'Root', children: [{ id: 'child', label: 'Child' }], metadata: { source: 'ssh' } }; tree.nodes = [node]; await settle();
  let expanded; tree.addEventListener('gt-expanded-change', (event) => { expanded = event.detail.value; });
  const treeNode = tree.shadowRoot.querySelector('gt-tree-node-item'); treeNode.shadowRoot.querySelector('[part~="toggle"]').click();
  check(expanded?.[0] === 'root' && tree.expandedIds.length === 0, 'tree expansion remains controlled');
  tree.expandedIds = expanded; node.label = 'Updated'; await tree.refresh(); await settle();
  check(treeNode.shadowRoot.querySelector('[part="label"]').textContent === 'Updated', 'tree refresh preserves data identity after mutation');

  const transfer = catalog.querySelector('gt-transfer-box'); transfer.items = [{ key: 'locked', label: 'Pinned', locked: true }, { key: 'extra', label: 'Extra' }, { key: 'disabled', label: 'Disabled', disabled: true }]; transfer.modelValue = ['locked', 'extra']; await settle();
  let next; transfer.addEventListener('gt-change', (event) => { next = event.detail.value; });
  const clear = transfer.shadowRoot.querySelector('[data-action="remove-all"]');
  (clear?.shadowRoot?.querySelector('button') ?? clear)?.click();
  check(next?.join(',') === 'locked', 'transfer clearing preserves locked selection');
  const transferSection = transfer.parentElement;
  transferSection.style.width = '238px'; await settle();
  const transferBase = transfer.shadowRoot.querySelector('[part="base"]');
  check(getComputedStyle(transferBase).gridTemplateColumns.split(' ').length === 1, 'transfer stacks panels in narrow containers');
  check(transfer.scrollWidth <= transfer.clientWidth + 1, 'transfer avoids horizontal overflow at 238px');
  transferSection.style.width = ''; await settle();

  const tip = catalog.querySelector('gt-tooltip'); tip.content = 'A description'; tip.anchor = input; tip.open = true; await settle();
  panel = document.querySelector('[data-gt-overlay="tooltip"] [part="panel"]');
  check(Boolean(panel) && input.getAttribute('aria-describedby')?.includes(panel.id), 'tooltip portal exposes accessible description');
  tip.remove(); await settle(); check(!document.querySelector('[data-gt-overlay="tooltip"]'), 'tooltip teardown releases body portal');

  const scrollbar = catalog.querySelector('gt-scrollbar'); scrollbar.alwaysVisible = false; scrollbar.showOnHover = false; scrollbar.innerHTML = '<input><div style="height:500px">Long content</div>'; await settle();
  scrollbar.querySelector('input').focus();
  const viewport = scrollbar.shadowRoot.querySelector('[part="viewport"]'); viewport.scrollTop = 80; viewport.dispatchEvent(new Event('scroll'));
  check(scrollbar.classList.contains('is-scrolling'), 'scroll handler marks host immediately');
  await new Promise((resolve) => setTimeout(resolve, 80));
  const rail = scrollbar.shadowRoot.querySelector('[part="rail-y"]');
  check(Number(getComputedStyle(rail).opacity) > 0, 'scrollbar appears while scrolling');
  await new Promise((resolve) => setTimeout(resolve, 750));
  check(Number(getComputedStyle(scrollbar.shadowRoot.querySelector('[part="rail-y"]')).opacity) === 0, 'scrollbar hides after 500ms with focused input');
}
