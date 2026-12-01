import { h, mount } from '../../dom.js';
import { icon } from '../../icons.js';
import { api } from '../../api.js';
import { dateTime, naira, sentence } from '../../format.js';
import { clean, emptyMapping, missingRequired } from '../../mapping.js';
import { MappingEditor } from '../../mapping-editor.js';
import { Alert, Badge, Button, Card, Check, Empty, Field, Input, Notice, PageHead, Select, Spinner, Table, openModal, run } from '../../ui.js';

const statusTone = { SUCCESS: 'green', RUNNING: '', ABORTED: 'amber', FAILED: 'red' };
const typeLabel = { ARCGIS: 'ArcGIS', WFS: 'WFS', URL: 'File URL' };
const authLabel = { NONE: 'No credentials', BEARER: 'Bearer token', BASIC: 'Username and password', HEADER: 'Custom header', ARCGIS_TOKEN: 'ArcGIS token' };
const fieldName = { fileNo: 'File number', gisId: 'GIS id', ownerName: 'Owner', phone: 'Phone', lgaId: 'LGA', landUse: 'Land use', plotSizeSqm: 'Plot size', annualRentKobo: 'Rent', status: 'Status', location: 'Location' };
const show = (f, v) => (v === null || v === undefined || v === '' ? 'none' : f === 'annualRentKobo' ? naira(Number(v)) : String(v));

// ---------- what one sync run did ----------
function runDetail(id) {
  openModal({ title: 'Sync details', wide: true }, (close) => {
    const box = h('div', null, Spinner());
    api(`/gis/runs/${id}`, { staff: true }).then((r) => {
      const c = r.counts;
      const tiles = [['Read', c.fetched], ['New', c.created], ['Changed', c.updated], ['Unchanged', c.unchanged], ['Not in GIS', c.missing], ['Rejected', c.rejected], ['Need review', c.needsReview], ['Bills created', c.billsCreated], ['Flagged missing', c.flaggedMissing]];
      mount(box, h('div', { class: 'stack-sm small' },
        h('div', { class: 'row wrap' }, Badge(statusTone[r.status], sentence(r.status)), h('span', { class: 'muted' }, `${r.dryRun ? 'Preview (nothing was saved)' : 'Applied'} · ${r.trigger === 'SCHEDULED' ? 'scheduled' : 'manual'} · ${dateTime(r.startedAt)}`)),
        r.error && Alert('error', null, r.error),
        r.guard && Alert('warn', 'Safety check', h('span', { class: 'row items-start gap-2' }, icon('alertTriangle'), r.guard)),
        h('dl', { class: 'grid cols-3 keep' }, tiles.map(([k, v]) => h('div', { style: { border: '1px solid var(--line)', borderRadius: '8px', padding: '.75rem' } }, h('dt', { class: 'muted' }, k), h('dd', { class: 'bold nums', style: { fontSize: '1.25rem' } }, v.toLocaleString())))),
        r.changes.length > 0 && h('div', null, h('h3', { style: { fontSize: '1rem', marginBottom: '.25rem' } }, 'What changed ', r.changes.length >= 100 && h('span', { class: 'muted', style: { fontWeight: 400 } }, '(first 100)')),
          h('ul', { class: 'list-box divide', style: { maxHeight: '14rem' } }, r.changes.map((ch) => h('li', { style: { padding: '.625rem' } }, h('span', { class: 'medium' }, ch.fileNo),
            ch.fields.map((f) => h('div', { class: 'xs muted' }, `${fieldName[f] ?? f}: `, h('span', { class: 'strike' }, show(f, ch.before[f])), ' → ', h('span', { class: 'medium', style: { color: 'var(--ink)' } }, show(f, ch.after[f])))))))),
        r.errors.length > 0 && h('div', null, h('h3', { style: { fontSize: '1rem', marginBottom: '.25rem' } }, 'Rows that could not be used'),
          h('ul', { class: 'list-box divide xs', style: { maxHeight: '10rem' } }, r.errors.map((e) => h('li', { style: { padding: '.625rem' } }, h('span', { class: 'medium' }, e.fileNo ?? `Row ${e.row}`), `: ${e.message}`)))),
        h('div', { class: 'row end' }, Button({ onclick: close }, 'Close'))));
    }).catch((e) => mount(box, Alert('error', null, e.message)));
    return box;
  });
}

// ---------- connect / edit a source ----------
function sourceEditor(source, onSaved) {
  openModal({ title: source ? `Edit ${source.name}` : 'Connect a GIS', wide: true }, (close) => {
    const o = source?.options ?? {};
    let mapping = { ...emptyMapping(), ...(source?.mapping ?? {}) };
    mapping.fields = { ...mapping.fields };
    let info = null;
    const stepBox = h('div');

    // -- step 1: where the GIS is
    const name = Input({ id: 'gn', required: true, minlength: 2, value: source?.name ?? '', placeholder: 'e.g. Benue land parcels' });
    const type = Select({ id: 'gt', value: source?.type ?? 'ARCGIS' }, [['ARCGIS', 'ArcGIS layer (REST)'], ['WFS', 'WFS (OGC / GeoServer)'], ['URL', 'GeoJSON or CSV file at a URL']]);
    const schedule = Select({ id: 'gs', value: source?.schedule ?? 'MANUAL' }, [['MANUAL', 'Only when I press Sync'], ['NIGHTLY', 'Every night']]);
    const url = Input({ id: 'gu', type: 'url', required: true, value: source?.url ?? '', placeholder: 'https://' });
    const typeName = Input({ id: 'gw', value: o.typeName ?? '', placeholder: 'workspace:layer' });
    const where = Input({ id: 'gf', value: o.where ?? '' });
    const authType = Select({ id: 'ga', value: source?.auth.type ?? 'NONE' }, Object.entries(authLabel));
    const username = Input({ id: 'gun', value: source?.auth.username ?? '', autocomplete: 'off' });
    const headerName = Input({ id: 'gh', value: source?.auth.headerName ?? '', placeholder: 'X-Api-Key' });
    const secret = Input({ id: 'gk', type: 'password', autocomplete: 'new-password' });
    const flagMissing = h('input', { type: 'checkbox', checked: source?.flagMissing ?? true });
    const urlHint = h('p', { class: 'hint' });
    const secretLabel = h('label', { for: 'gk' });
    const secretHint = h('p', { class: 'hint' });
    const wrap = (...kids) => h('div', { class: 'field' }, ...kids);
    const fWfs = Field({ label: 'Layer name (typeName)', id: 'gw' }, typeName);
    const fWhere = Field({ label: 'Filter (optional)', id: 'gf', hint: 'An ArcGIS WHERE clause, for example STATUS = \'Granted\'. Leave empty for everything.' }, where);
    const fUser = Field({ label: 'Username', id: 'gun' }, username);
    const fHeader = Field({ label: 'Header name', id: 'gh' }, headerName);
    const fSecret = wrap(secretLabel, secret, secretHint);

    const conditional = () => {
      const t = type.value, a = authType.value;
      urlHint.textContent = t === 'ARCGIS' ? 'The layer address, ending in /FeatureServer/0 or /MapServer/0.' : t === 'WFS' ? 'The WFS address, for example https://host/geoserver/wfs.' : 'A direct link to a .geojson or .csv file.';
      fWfs.hidden = t !== 'WFS'; typeName.required = t === 'WFS';
      fWhere.hidden = t !== 'ARCGIS';
      fUser.hidden = a !== 'BASIC'; fHeader.hidden = a !== 'HEADER'; fSecret.hidden = a === 'NONE';
      secretLabel.textContent = a === 'BASIC' ? 'Password' : 'Token or key';
      secretHint.textContent = source?.auth.hasSecret ? 'A credential is stored (encrypted). Leave blank to keep it.' : 'Stored encrypted; it is never shown again.';
    };
    type.addEventListener('change', conditional); authType.addEventListener('change', conditional);

    const config = () => ({
      type: type.value, url: url.value.trim(),
      options: { ...(where.value && type.value === 'ARCGIS' ? { where: where.value } : {}), ...(typeName.value && type.value === 'WFS' ? { typeName: typeName.value } : {}), ...(o.pageSize ? { pageSize: o.pageSize } : {}) },
      auth: { type: authType.value, headerName: authType.value === 'HEADER' ? headerName.value : undefined, username: authType.value === 'BASIC' ? username.value : undefined, secret: secret.value || undefined },
    });

    const notice1 = Notice();
    const testBtn = Button({ type: 'submit' }, 'Test connection');
    const step1 = () => {
      conditional();
      mount(stepBox, h('form', { class: 'stack-sm', onsubmit: (e) => {
        e.preventDefault();
        run(testBtn, async () => {
          notice1.clear();
          info = await api('/gis/sources/test', { staff: true, json: { ...config(), sourceId: source?.id } });
          if (!Object.keys(mapping.fields).length) mapping.fields = { ...info.suggestedMapping.fields };
          step2();
        }, (err) => notice1.error(err));
      } },
      Field({ label: 'Name', id: 'gn' }, name),
      h('div', { class: 'grid sm-cols-2' }, Field({ label: 'Kind of source', id: 'gt' }, type), Field({ label: 'Check for changes', id: 'gs' }, schedule)),
      h('div', { class: 'field' }, h('label', { for: 'gu' }, 'Address (URL)'), url, urlHint), fWfs, fWhere,
      h('div', { class: 'grid sm-cols-2' }, Field({ label: 'Credentials', id: 'ga' }, authType), fUser, fHeader),
      fSecret,
      h('label', { class: 'check' }, flagMissing, 'Flag titles that disappear from the GIS for review (they are never deleted)'),
      notice1, h('div', { class: 'row end gap-2' }, Button({ variant: 'outline', onclick: close }, 'Cancel'), testBtn)));
    };

    // -- step 2: match the columns
    const step2 = () => {
      const notice2 = Notice();
      const saveBtn = Button({ onclick: () => run(saveBtn, async () => {
        const body = { name: name.value, ...config(), mapping: clean(mapping), schedule: schedule.value, flagMissing: flagMissing.checked, enabled: true };
        await (source ? api(`/gis/sources/${source.id}`, { method: 'PUT', staff: true, json: body }) : api('/gis/sources', { staff: true, json: body }));
        close(); onSaved();
      }, (err) => notice2.error(err)) }, source ? 'Save changes' : 'Save connection');
      const refresh = () => { saveBtn.disabled = missingRequired(mapping).length > 0; };
      refresh();
      mount(stepBox, h('div', { class: 'stack-sm' },
        Alert('success', null, `Connected. Read ${info.rowCount} sample ${info.hasGeometry ? 'parcels with map shapes' : 'rows'}. Now match the GIS columns to SLIRMS fields.`),
        h('div', { class: 'stack-sm', style: { maxHeight: '55vh', overflowY: 'auto' } }, MappingEditor(info, mapping, refresh)),
        notice2, h('div', { class: 'row between' }, Button({ variant: 'outline', onclick: step1 }, 'Back'), saveBtn)));
    };

    step1();
    return stepBox;
  });
}

// ---------- the page ----------
export default function GisSync({ scope, onCleanup, alive }) {
  const { isSuper } = scope;
  const data = { sources: [], runs: [] };
  const cards = h('div', { class: 'grid lg-cols-2' });
  const runsBox = h('div');
  const errors = h('div');
  const fail = (e) => mount(errors, Alert('error', null, e.message));
  const initial = h('div', null, Spinner());
  let timer;
  onCleanup(() => clearTimeout(timer));

  const running = () => data.runs.some((r) => r.status === 'RUNNING');
  const sourceName = (id) => data.sources.find((s) => s.id === id)?.name ?? 'Removed source';

  async function fetchAll() {
    const [sources, runs] = await Promise.all([api('/gis/sources', { staff: true }), api('/gis/runs', { staff: true, query: { limit: 15 } })]);
    data.sources = sources; data.runs = runs;
    if (!alive()) return;
    draw();
    clearTimeout(timer);
    if (running()) timer = setTimeout(() => fetchAll().catch(() => {}), 2500); // poll while something is running
  }

  function sourceCard(s) {
    const busy = running() || s.running;
    const preview = Button({ variant: 'outline', disabled: busy, onclick: () => start(s, true, preview) }, icon('refresh'), 'Preview changes');
    const sync = Button({ disabled: busy || !s.mapping, onclick: () => confirm(`Sync “${s.name}” now? Titles will be created and updated from the GIS.`) && start(s, false, sync) }, 'Sync now');
    return Card('pad stack-sm',
      h('div', { class: 'row between items-start' },
        h('div', { style: { minWidth: 0 } }, h('h2', { class: 'truncate' }, s.name), h('p', { class: 'xs muted truncate', title: s.url }, s.url)),
        h('div', { class: 'row wrap gap-1', style: { justifyContent: 'flex-end', flex: 'none' } }, Badge('', typeLabel[s.type]), Badge(s.schedule === 'NIGHTLY' ? 'green' : '', s.schedule === 'NIGHTLY' ? 'Nightly' : 'Manual'))),
      h('p', { class: 'small muted' }, s.running ? 'Syncing now…' : s.lastRunAt ? ['Last sync ', dateTime(s.lastRunAt), ' ', Badge(statusTone[s.lastStatus ?? 'SUCCESS'], (s.lastStatus ?? '').toLowerCase(), 'ml-1')] : 'Never synced', s.auth.hasSecret && ' · credential stored'),
      h('div', { class: 'row wrap gap-2' }, preview, sync,
        isSuper && [
          Button({ variant: 'ghost', 'aria-label': `Edit ${s.name}`, onclick: () => sourceEditor(s, () => fetchAll().catch(fail)) }, icon('pencil')),
          Button({ variant: 'ghost', 'aria-label': `Delete ${s.name}`, onclick: () => confirm(`Remove “${s.name}”? Existing titles are kept.`) && api(`/gis/sources/${s.id}`, { method: 'DELETE', staff: true }).then(() => fetchAll()).catch(fail) }, icon('trash', 'icon red'))]));
  }

  function start(s, dry, btn) {
    return run(btn, async () => { await api(`/gis/sources/${s.id}/sync`, { method: 'POST', staff: true, query: { dry_run: String(dry) }, json: {} }); mount(errors); await fetchAll(); }, fail);
  }

  function draw() {
    mount(initial);
    mount(cards, data.sources.map(sourceCard));
    mount(runsBox, Table(['When', 'Source', 'Status', { t: 'Read', right: true }, { t: 'New', right: true }, { t: 'Changed', right: true }, { t: 'Not in GIS', right: true }, { t: 'Details', sr: true }],
      data.runs.map((r) => [
        h('div', null, dateTime(r.startedAt), h('br'), h('span', { class: 'xs muted' }, `${r.dryRun ? 'Preview' : 'Sync'} · ${r.trigger === 'SCHEDULED' ? 'scheduled' : 'manual'}`)),
        sourceName(r.sourceId),
        h('div', null, Badge(statusTone[r.status], r.status === 'RUNNING' ? 'Running…' : sentence(r.status)), r.guard && h('span', { title: 'Safety check triggered', style: { marginLeft: '.25rem' } }, icon('alertTriangle', 'icon amber'))),
        { v: r.counts.fetched.toLocaleString(), right: true }, { v: r.counts.created.toLocaleString(), right: true }, { v: r.counts.updated.toLocaleString(), right: true }, { v: r.counts.missing.toLocaleString(), right: true },
        { v: Button({ variant: 'outline', size: 'sm', onclick: () => runDetail(r.id) }, 'Details'), right: true }])),
      data.runs.length === 0 && Empty('No syncs yet.'));
    if (data.sources.length === 0) mount(cards, Card('', Empty(isSuper ? 'No GIS connected yet. Press “Connect a GIS” to set one up.' : 'No GIS has been connected for this state yet. Ask the platform administrator to set one up.')));
  }

  fetchAll().catch((e) => mount(initial, Alert('error', null, e.message)));
  return h('div', { class: 'stack' },
    PageHead('GIS sync', 'Keep titles in step with the state’s land information system. Preview first: nothing changes until you press Sync. Titles that disappear are flagged for review, never deleted.',
      isSuper && Button({ onclick: () => sourceEditor(null, () => fetchAll().catch(fail)) }, icon('plus'), 'Connect a GIS')),
    errors, initial, cards,
    Card('', h('div', { class: 'pad pad-b0' }, h('h2', null, 'Recent syncs')), runsBox));
}
