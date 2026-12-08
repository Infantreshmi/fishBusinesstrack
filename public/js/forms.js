import { api, state } from './api.js';
import { h, toast, errorBox, money } from './ui.js';
import { readBillText } from './ocr.js';
import { parseReceiptText } from './receipt-parser.js';

const refCache = new Map();

/** Loads choices for a reference field (e.g. boats). Cached per dialog open. */
async function refOptions(ref) {
  if (!refCache.has(ref)) {
    const rows = await api('GET', `/api/${ref}`);
    refCache.set(ref, rows.map((row) => ({ value: row.id, label: refLabel(ref, row) })));
  }
  return refCache.get(ref);
}

function refLabel(ref, row) {
  switch (ref) {
    case 'trips':
      return `${row.boat_name} · ${row.departed_at.replace('T', ' ')} (${row.status})`;
    case 'receipts':
      return `${row.original_name ?? 'Bill'} · #${row.id}`;
    case 'boats':
      return row.name + (row.active === false ? ' (inactive)' : '');
    default:
      return row.name;
  }
}

function inputFor(field, value) {
  const common = { name: field.key, id: `f-${field.key}`, required: Boolean(field.required), disabled: Boolean(field.disabled) };
  switch (field.type) {
    case 'textarea':
      return h('textarea', { ...common, rows: 2, maxlength: field.max ?? 2000, value: value ?? '' });
    case 'int':
    case 'num':
      return h('input', { ...common, type: 'number', step: field.type === 'int' ? '1' : 'any', min: field.min ?? 0, value: value ?? '' });
    case 'money':
      return h('input', { ...common, type: 'number', step: '0.01', min: '0', inputmode: 'decimal', value: value ?? '' });
    case 'kg':
      return h('input', { ...common, type: 'number', step: '0.001', min: '0', inputmode: 'decimal', value: value ?? '' });
    case 'date':
      return h('input', { ...common, type: 'date', value: value ?? '' });
    case 'datetime':
      return h('input', { ...common, type: 'datetime-local', value: value ?? '' });
    case 'bool':
      return h('input', { ...common, type: 'checkbox', checked: value === undefined ? true : Boolean(value) });
    case 'enum':
      return h(
        'select',
        common,
        field.required ? null : h('option', { value: '' }, '—'),
        (field.options ?? []).map((o) => h('option', { value: o.value, selected: value === o.value }, o.label)),
      );
    case 'ref':
      return h('select', common, h('option', { value: '' }, '— none —'));
    case 'password':
      return h('input', { ...common, type: 'password', autocomplete: 'new-password', minlength: 8, value: '' });
    default:
      return h('input', { ...common, type: 'text', maxlength: field.max ?? 200, value: value ?? '' });
  }
}

/**
 * Generic dialog form.
 *  fields: [{ key, label, type, required, options, ref, help, min, max }]
 *  values: initial values keyed by field key
 *  submit(body) -> Promise<result>; resolves the returned promise of openForm
 *  extra(formApi) -> { node?, body?() } optional extra UI and body data
 */
export function openForm({ title, fields, values = {}, submit, submitLabel = 'Save', extra = null, wide = false }) {
  return new Promise((resolve) => {
    refCache.clear();
    const dialog = h('dialog', { class: `modal ${wide ? 'wide' : ''}` });
    const errorSlot = h('div');
    const form = h('form', { class: 'form-grid', novalidate: true });
    const controls = new Map();

    const formApi = {
      form,
      setValue(key, value) {
        const el = controls.get(key);
        if (!el) return;
        if (el.type === 'checkbox') el.checked = Boolean(value);
        else el.value = value ?? '';
      },
      getValue(key) {
        const el = controls.get(key);
        return el ? el.value : undefined;
      },
    };

    const rows = [];
    for (const field of fields) {
      if (field.type === 'crew') {
        const selected = new Set((values.crew ?? []).map((c) => (typeof c === 'object' ? c.id : c)));
        const boxes = (field.options ?? []).map((o) =>
          h(
            'label',
            { class: 'check' },
            h('input', { type: 'checkbox', value: o.value, checked: selected.has(o.value), 'data-crew': '1' }),
            ` ${o.label}`,
          ),
        );
        rows.push(h('fieldset', { class: 'span-2 crew' }, h('legend', {}, field.label), boxes.length ? boxes : h('p', { class: 'muted' }, 'Add crew under Crew & employees first.')));
        continue;
      }
      let initial = values[field.key];
      if (field.type === 'ref') initial = values[field.key] ?? null;
      const control = inputFor(field, initial);
      controls.set(field.key, control);
      const wide2 = ['textarea'].includes(field.type) ? 'span-2' : '';
      rows.push(
        h(
          'label',
          { class: `field ${wide2}` },
          h('span', { class: 'field-label' }, field.label, field.required ? h('abbr', { title: 'required' }, ' *') : null),
          control,
          field.help ? h('small', { class: 'help' }, field.help) : null,
        ),
      );
      if (field.type === 'ref') {
        refOptions(field.ref).then((opts) => {
          for (const o of opts) {
            control.append(h('option', { value: o.value, selected: String(o.value) === String(initial) }, o.label));
          }
        }).catch(() => {});
      }
    }

    const extraPart = extra ? extra(formApi) : null;
    const submitBtn = h('button', { type: 'submit', class: 'btn primary' }, submitLabel);
    const cancel = h('button', { type: 'button', class: 'btn ghost', onclick: () => dialog.close('cancel') }, 'Cancel');

    form.append(
      ...[
        extraPart?.node ?? null,
        ...rows,
        h('div', { class: 'span-2' }, errorSlot),
        h('div', { class: 'form-actions span-2' }, cancel, submitBtn),
      ].filter(Boolean),
    );

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      errorSlot.replaceChildren();
      const body = {};
      for (const field of fields) {
        if (field.type === 'crew') {
          body.crew = [...form.querySelectorAll('input[data-crew]:checked')].map((el) => Number(el.value));
          continue;
        }
        const el = controls.get(field.key);
        if (!el) continue;
        if (field.type === 'bool') body[field.key] = el.checked;
        else body[field.key] = el.value === '' ? null : el.value;
      }
      if (extraPart?.body) Object.assign(body, extraPart.body());
      submitBtn.disabled = true;
      try {
        const result = await submit(body);
        dialog.close('saved');
        resolve(result);
      } catch (err) {
        errorSlot.replaceChildren(errorBox(err.message));
      } finally {
        submitBtn.disabled = false;
      }
    });

    dialog.append(h('div', { class: 'modal-head' }, h('h2', {}, title), h('button', { type: 'button', class: 'icon-btn', 'aria-label': 'Close', onclick: () => dialog.close('cancel') }, '×')), form);
    dialog.addEventListener('close', () => {
      dialog.remove();
      if (dialog.returnValue !== 'saved') resolve(null);
    });
    document.body.append(dialog);
    dialog.showModal();
    (form.querySelector('input:not([type=checkbox]):not([type=hidden]), select, textarea') ?? submitBtn).focus();
  });
}

/** Form for a master or transaction record, driven by the server metadata. */
export async function openRecordForm({ resource, id = null, presets = {}, hide = [], extra = null, title }) {
  const meta = state.meta.resources[resource];
  let values = { ...presets };
  if (id) values = { ...(await api('GET', `/api/${resource}/${id}`)) };
  else values = { ...values };

  const fields = meta.fields.filter((f) => !hide.includes(f.key));
  if (meta.crew) {
    const employees = await api('GET', '/api/employees');
    fields.push({
      key: 'crew',
      type: 'crew',
      label: 'Crew on board',
      options: employees.filter((e) => e.active).map((e) => ({ value: e.id, label: `${e.name} (${e.role_title})` })),
    });
  }

  const label = title ?? `${id ? 'Edit' : 'New'} ${meta.singular.toLowerCase()}`;
  // Hidden fields still need their preset values (e.g. the trip a catch belongs to).
  const hiddenPresets = Object.fromEntries(Object.entries(presets).filter(([k]) => hide.includes(k)));
  const wrappedExtra = (formApi) => {
    const inner = extra ? extra(formApi) : null;
    return {
      node: inner?.node ?? null,
      body: () => ({ ...(id ? {} : hiddenPresets), ...(inner?.body?.() ?? {}) }),
    };
  };
  return openForm({
    title: label,
    fields,
    values,
    wide: resource === 'expenses' || resource === 'trips',
    extra: wrappedExtra,
    submit: (body) =>
      api(id ? 'PATCH' : 'POST', id ? `/api/${resource}/${id}` : `/api/${resource}`, body).then((row) => {
        toast(`${meta.singular} saved`);
        return row;
      }),
  });
}

/**
 * Bill scanning panel for expense forms.
 * Upload the photo, read it in the browser, pre-fill empty fields, and keep the receipt link.
 * The user always reviews the suggestions before the expense is saved.
 */
export function receiptPanel(formApi) {
  let receiptId = null;
  const status = h('p', { class: 'help', role: 'status' }, 'Take a photo or choose a bill. The app will read the amount, date and vendor for you to check.');
  const preview = h('div', { class: 'receipt-preview' });
  const ocrDetails = h('details', { class: 'ocr-text', hidden: true }, h('summary', {}, 'Text read from the bill'), h('pre', { class: 'ocr-pre' }));
  const input = h('input', {
    type: 'file',
    accept: 'image/jpeg,image/png,image/webp,application/pdf',
    capture: 'environment',
    hidden: true,
    onchange: () => handleFile(input.files?.[0]),
  });
  const btn = h('button', { type: 'button', class: 'btn primary', onclick: () => input.click() }, '📷 Scan a bill');
  const replace = h('button', { type: 'button', class: 'btn ghost small', onclick: () => input.click(), hidden: true }, 'Choose another');

  function setStatus(text, tone = '') {
    status.className = `help ${tone}`;
    status.textContent = text;
  }

  async function handleFile(file) {
    if (!file) return;
    if (file.size > 10 * 1024 * 1024) {
      setStatus('That file is larger than 10 MB. Please take a smaller photo.', 'error-text');
      return;
    }
    btn.disabled = true;
    replace.hidden = true;
    preview.replaceChildren();
    if (file.type.startsWith('image/')) preview.append(h('img', { src: URL.createObjectURL(file), alt: 'Bill preview' }));
    else preview.append(h('p', { class: 'muted' }, `📄 ${file.name}`));

    try {
      setStatus('Uploading bill…');
      const up = await api('POST', '/api/receipts', file);
      receiptId = up.id;
      formApi.setValue('receipt_id', receiptId);

      if (file.type === 'application/pdf') {
        setStatus('Bill saved. PDFs cannot be read automatically, so please fill in the details. Photos are read automatically.', 'muted');
        return;
      }

      setStatus('Reading the bill… this can take a few seconds the first time.');
      const text = await readBillText(file, (p) => setStatus(`Reading the bill… ${Math.round(p * 100)}%`));
      const s = parseReceiptText(text);
      ocrDetails.hidden = false;
      ocrDetails.querySelector('pre').textContent = text || '(no text found)';

      const filled = [];
      const fillIfEmpty = (key, value, label) => {
        if (value === null || value === undefined || value === '') return;
        if (formApi.getValue(key) === '' || formApi.getValue(key) === undefined) {
          formApi.setValue(key, value);
          filled.push(label);
        }
      };
      fillIfEmpty('amount', s.amount, 'amount');
      fillIfEmpty('expense_date', s.date, 'date');
      fillIfEmpty('vendor', s.vendor, 'vendor');
      fillIfEmpty('description', s.description, 'description');
      fillIfEmpty('category', s.category, 'category');
      fillIfEmpty('quantity', s.quantity, 'quantity');
      fillIfEmpty('unit', s.unit, 'unit');

      await api('PATCH', `/api/receipts/${receiptId}`, { ocr_text: text, ocr_fields: s }).catch(() => {});

      if (filled.length === 0) {
        setStatus("Couldn't find the details automatically. Please type them in, and the bill is still attached.", 'error-text');
      } else {
        const confidence = s.amountConfidence === 'low' ? ' The amount was a best guess, so please check it.' : '';
        setStatus(`Filled in ${filled.join(', ')}. Please check before saving.${confidence}`, 'ok-text');
      }
    } catch (err) {
      setStatus(err.message, 'error-text');
    } finally {
      btn.disabled = false;
      replace.hidden = false;
    }
  }

  const node = h(
    'div',
    { class: 'receipt-panel span-2' },
    h('div', { class: 'receipt-row' }, btn, replace, input),
    preview,
    status,
    ocrDetails,
  );
  return { node, body: () => (receiptId ? { receipt_id: receiptId } : {}) };
}

export { money };
