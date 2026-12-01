// "Match your columns": used when uploading a file and when setting up a GIS connection.
// It edits the `mapping` object it is given, in place (see mapping.js for its shape).
import { h } from './dom.js';
import { FIELDS } from './mapping.js';
import { Badge, Card, Field, Select, Table } from './ui.js';

/** info: { headers, sample, stateLgas, stateLandUses }. `onChange` runs after every edit. */
export function MappingEditor(info, mapping, onChange) {
  const rows = FIELDS.map((f) => {
    const example = h('span', { class: 'muted' }, mapping.fields[f.key] ? info.sample[0]?.[mapping.fields[f.key]] ?? '' : '');
    const select = Select({
      'aria-label': `Column for ${f.label}`, value: mapping.fields[f.key] ?? '',
      onchange: (e) => { mapping.fields[f.key] = e.target.value || undefined; example.textContent = e.target.value ? info.sample[0]?.[e.target.value] ?? '' : ''; onChange?.(); },
    }, [['', f.required ? 'Choose a column' : 'Not in data'], ...info.headers]);
    return [
      h('div', null, h('span', { class: 'medium' }, f.label), f.required && Badge('', 'Required', 'ml-2'), f.hint && h('p', { class: 'xs muted' }, f.hint)),
      select, example,
    ];
  });

  const opt = (key, label, hint, items, id) => Field({ label, hint, id }, Select({ value: mapping[key] ?? '', onchange: (e) => { mapping[key] = e.target.value; onChange?.(); } }, items));
  const none = (items) => [['', 'No'], ...items];

  return [
    Card('', h('div', { class: 'pad pad-b0' }, h('h2', null, 'Match your columns')),
      Table(['SLIRMS field', 'Column in your data', 'Example from first row'], rows)),
    h('details', { class: 'card pad' },
      h('summary', null, 'Other options'),
      h('div', { class: 'grid sm-cols-2 lg-cols-3 mt-4' },
        opt('defaultLga', 'Everything is in one LGA', 'Use when there is no LGA column.', none(info.stateLgas), 'dl'),
        opt('defaultLandUse', 'Everything is one land use', undefined, none(info.stateLandUses), 'du'),
        opt('rentMode', 'Rent', undefined, [['FILE_ELSE_CALCULATED', 'Use the data, else calculate'], ['FILE_ONLY', 'Use the data only'], ['CALCULATED_ONLY', 'Always calculate']], 'rm'),
        opt('rentUnit', 'Rent amounts are in', undefined, [['NAIRA', 'Naira'], ['KOBO', 'Kobo']], 'ru'),
        opt('plotSizeUnit', 'Plot size is in', undefined, [['SQM', 'Square metres'], ['HECTARES', 'Hectares'], ['SQFT', 'Square feet']], 'pu'))),
  ];
}
