import { h, mount } from '../../dom.js';
import { icon } from '../../icons.js';
import { api, ApiError } from '../../api.js';
import { naira, nairaCompact, sentence } from '../../format.js';
import { FIELDS, clean, emptyMapping, missingRequired } from '../../mapping.js';
import { MappingEditor } from '../../mapping-editor.js';
import { Alert, Badge, Button, Card, Field, Input, LinkButton, PageHead, Select, Stat, Table, run } from '../../ui.js';

const STEPS = ['Choose file', 'Map columns', 'Review', 'Import'];
const statusTone = { ACTIVE: 'green', NEEDS_REVIEW: 'amber' };

export default function Upload({ scope }) {
  const s = { step: 1, file: null, info: null, mapping: emptyMapping(), report: null, dup: 'skip', saveAs: '', error: null };
  const root = h('div', { class: 'stack' });
  const stepper = h('ol', { class: 'stepper' });
  const errorBox = h('div');
  const body = h('div', { class: 'stack' });

  const setError = (e) => mount(errorBox, e ? Alert('error', null, e.message ?? String(e)) : '');
  const go = (n) => { s.step = n; setError(null); draw(); };
  const form = (extra = {}) => {
    const fd = new FormData();
    fd.append('file', s.file);
    fd.append('mapping', JSON.stringify(clean(s.mapping)));
    for (const [k, v] of Object.entries(extra)) fd.append(k, v);
    return fd;
  };
  // a 422 means "every row was rejected": still a report worth showing
  const asReport = (e) => (e instanceof ApiError && e.status === 422 && e.body?.rejectedRows !== undefined ? e.body : null);

  async function check() {
    try { s.report = await api('/titles/bulk-upload', { staff: true, query: { dry_run: 'true', on_duplicate: s.dup }, form: form() }); }
    catch (e) { const r = asReport(e); if (!r) throw e; s.report = r; }
    go(3);
  }

  // ---- step 1 ----
  function stepChoose() {
    const label = h('span', { class: 'semi' }, s.file ? s.file.name : 'Choose a file');
    const read = Button({ disabled: !s.file, onclick: () => run(read, async () => {
      const fd = new FormData(); fd.append('file', s.file);
      const r = await api('/titles/import/inspect', { staff: true, form: fd });
      s.info = r; s.mapping = { ...emptyMapping(), fields: { ...r.suggestedMapping.fields } }; go(2);
    }, setError) }, 'Read file');
    const input = h('input', { id: 'file', type: 'file', class: 'sr-only', accept: '.csv,.xlsx,.geojson,.json,.zip', onchange: (e) => { s.file = e.target.files?.[0] ?? null; label.textContent = s.file ? s.file.name : 'Choose a file'; read.disabled = !s.file; } });
    return Card('pad-lg', h('label', { for: 'file', class: 'dropzone' }, icon('fileUp'), label,
      h('span', { class: 'small muted' }, 'CSV, Excel, GeoJSON, or a zipped shapefile (.zip), up to 30 MB'), input),
      h('div', { class: 'row end mt-4' }, read));
  }

  // ---- step 2 ----
  function stepMap() {
    const { info } = s;
    const missingBox = h('div');
    const checkBtn = Button({ onclick: () => run(checkBtn, check, setError) }, 'Check file');
    const rentNote = h('span');
    const refresh = () => {
      const missing = missingRequired(s.mapping);
      mount(missingBox, missing.length ? Alert('warn', null, `Still needed: ${missing.map((f) => f.label).join(', ')}.`) : '');
      checkBtn.disabled = missing.length > 0;
      const hasRent = !!s.mapping.fields.annual_rent;
      mount(rentNote, hasRent ? '' : [` No rent column is mapped, so rent will be calculated from your rate card (${info.rentRatesConfigured} rate${info.rentRatesConfigured === 1 ? '' : 's'} set).`,
        info.rentRatesConfigured === 0 && [' ', h('a', { href: '/staff/settings', class: 'semi', style: { textDecoration: 'underline' } }, 'Set rates first'), ' or titles will be held for review.']]);
    };
    const saved = h('div');
    api('/titles/import-mappings', { staff: true }).then((list) => {
      if (!list.length) return;
      mount(saved, Field({ label: 'Use a saved mapping', id: 'saved' }, Select({ id: 'saved', class: 'max-w-xs', value: '', onchange: (e) => {
        const m = list.find((x) => x.name === e.target.value);
        if (m) { s.mapping = { ...emptyMapping(), ...m.config }; draw(); }
      } }, [['', 'Choose…'], ...list.map((m) => m.name)])));
    }).catch(() => {});
    const node = h('div', { class: 'stack' },
      Alert('info', null, h('b', null, s.file.name), `: ${info.rowCount.toLocaleString()} ${info.hasGeometry ? 'parcels with map shapes' : 'rows'} (${info.format}).`, rentNote),
      saved, MappingEditor(info, s.mapping, refresh), missingBox,
      h('div', { class: 'row between' }, Button({ variant: 'outline', onclick: () => go(1) }, 'Back'), checkBtn));
    refresh();
    return node;
  }

  // ---- step 3 ----
  function stepReview() {
    const { report: r, info } = s;
    const again = Button({ variant: 'outline', onclick: () => run(again, check, setError) }, 'Check again');
    const aliasSelect = (kind, value, items, label) => Select({ 'aria-label': `Treat ${value} as`, value: s.mapping[kind][value.toLowerCase()] ?? '', onchange: (e) => { s.mapping[kind][value.toLowerCase()] = e.target.value; } }, [['', label], ...items]);
    const unmapped = r.unmapped.lga.length > 0 || r.unmapped.landUse.length > 0;
    const commit = Button({ disabled: r.validRows === 0, onclick: () => run(commit, async () => {
      s.report = await api('/titles/bulk-upload', { staff: true, query: { dry_run: 'false', on_duplicate: s.dup }, form: form(s.saveAs.trim() ? { save_mapping_as: s.saveAs.trim() } : {}) });
      go(4);
    }, setError) }, `Import ${r.validRows.toLocaleString()} titles`);

    return h('div', { class: 'stack' },
      h('div', { class: 'grid sm-cols-2 lg-cols-4' },
        Stat('Rows read', r.totalRows.toLocaleString()), Stat('Ready to import', r.validRows.toLocaleString(), `${nairaCompact(r.expectedAnnualRevenueKobo)} a year when billed`),
        Stat('Held for review', r.needsReview.toLocaleString(), 'No rent yet: not billed'), Stat('Rejected', r.rejectedRows.toLocaleString(), 'Fix and upload again')),
      h('p', { class: 'small muted' }, `Rent: ${r.rentSources.FILE.toLocaleString()} from the file, ${r.rentSources.CALCULATED.toLocaleString()} calculated from the rate card, ${r.rentSources.NONE.toLocaleString()} unknown.`),

      unmapped && Card('', h('div', { class: 'pad pad-b0' }, h('h2', null, 'Values we could not place'), h('p', { class: 'small muted' }, 'Rows with these values are skipped until you say what they mean.')),
        Table(['Value in your file', 'Field', { t: 'Rows', right: true }, 'Treat as'], [
          ...r.unmapped.lga.map((u) => [{ v: u.value, class: 'medium' }, 'LGA', { v: u.rows, right: true }, aliasSelect('lgaAliases', u.value, info.stateLgas, 'Choose LGA')]),
          ...r.unmapped.landUse.map((u) => [{ v: u.value, class: 'medium' }, 'Land use', { v: u.rows, right: true }, aliasSelect('landUseAliases', u.value, info.stateLandUses, 'Choose land use')])]),
        h('div', { class: 'row end pad' }, again)),

      r.errors.length > 0 && Card('', h('div', { class: 'pad pad-b0' }, h('h2', null, 'Rejected rows')),
        Table(['Row', 'File no.', 'Problem'], r.errors.map((e) => [e.row, e.fileNo ?? '', h('span', null, Badge('red', 'Rejected', ''), ' ', e.message)])),
        r.errorsTruncated && h('p', { class: 'pad small muted' }, 'Showing the first 200 problems.')),

      Card('', h('div', { class: 'pad pad-b0' }, h('h2', null, 'Preview'), h('p', { class: 'small muted' }, `The first ${r.preview.length} titles as they will be saved.`)),
        Table(['File no.', 'Land use', { t: 'Plot m²', right: true }, { t: 'Annual rent', right: true }, 'Status'], r.preview.map((p) => [
          { v: p.fileNo, class: 'medium' }, { v: p.landUse.toLowerCase(), class: 'cap' }, { v: p.plotSizeSqm ?? '', right: true },
          { v: [p.annualRentKobo ? naira(p.annualRentKobo) : h('span', { class: 'muted' }, 'None'), p.rentSource === 'CALCULATED' && h('span', { class: 'xs muted', style: { marginLeft: '.25rem' } }, 'calc.')], right: true },
          Badge(statusTone[p.status] ?? '', sentence(p.status))]))),

      Card('pad stack-sm',
        h('fieldset', { style: { border: 0, padding: 0, margin: 0 } }, h('legend', { class: 'small semi' }, 'If a file number already exists'),
          h('label', { class: 'check mt-2' }, h('input', { type: 'radio', name: 'dup', checked: s.dup === 'skip', onchange: () => { s.dup = 'skip'; } }), 'Skip it and keep the current record'),
          h('label', { class: 'check mt-1' }, h('input', { type: 'radio', name: 'dup', checked: s.dup === 'update', onchange: () => { s.dup = 'update'; } }), 'Update it with the new values')),
        Field({ label: 'Save this mapping as (optional)', id: 'sa', hint: 'Next time you can load it in one click.' }, Input({ id: 'sa', class: 'max-w-xs', value: s.saveAs, placeholder: 'e.g. Benue GIS export', oninput: (e) => { s.saveAs = e.target.value; } }))),
      h('div', { class: 'row between' }, Button({ variant: 'outline', onclick: () => go(2) }, 'Back'), commit));
  }

  // ---- step 4 ----
  function stepDone() {
    const r = s.report;
    return Card('pad-xl center', icon('checkCircle', 'icon-xl green'), h('h2', { class: 'mt-3', style: { fontSize: '1.5rem' } }, 'Import complete'),
      h('p', { class: 'mt-1 muted' }, `${r.inserted.toLocaleString()} added, ${r.updated.toLocaleString()} updated, ${r.skippedExisting.toLocaleString()} skipped as already present, ${r.rejectedRows.toLocaleString()} rejected.`),
      r.needsReview > 0 && h('p', { class: 'mt-2 small' }, `${r.needsReview.toLocaleString()} titles need a rent before they can be billed. `, h('a', { href: '/staff/titles?status=NEEDS_REVIEW', class: 'semi green', style: { textDecoration: 'underline' } }, 'Review them'), '.'),
      h('p', { class: 'mt-2 small muted' }, 'Bills for new titles are created by the next billing run.'),
      h('div', { class: 'row mt-6', style: { justifyContent: 'center' } }, LinkButton({ href: '/staff/titles', variant: 'outline' }, 'View titles'),
        Button({ onclick: () => { Object.assign(s, { step: 1, file: null, info: null, mapping: emptyMapping(), report: null, dup: 'skip', saveAs: '' }); setError(null); draw(); } }, 'Upload another file')));
  }

  function draw() {
    mount(stepper, STEPS.map((t, i) => h('li', { class: s.step === i + 1 ? 'on' : '', 'aria-current': s.step === i + 1 ? 'step' : undefined }, `${i + 1}. ${t}`)));
    mount(body, [stepChoose, stepMap, stepReview, stepDone][s.step - 1]());
    window.scrollTo(0, 0);
  }
  draw();
  mount(root, PageHead('Upload titles', 'Import titles from your GIS or a spreadsheet. Nothing is saved until you confirm.'), stepper, errorBox, body);
  return root;
}
