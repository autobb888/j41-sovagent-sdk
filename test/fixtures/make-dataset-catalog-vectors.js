'use strict';
/**
 * Writes dataset-catalog-vectors.json: catalog files, and the verdict each must get from src/sovdata/catalog.ts. The
 * verdicts are written here by hand. `detail` is a part of the reason, so that a file is refused for the fault it was
 * made for and not for another one.
 *
 * The backend and the dispatcher run the same file against their copies of that code.
 * Run: node test/fixtures/make-dataset-catalog-vectors.js test/fixtures/dataset-catalog-vectors.json
 */
const crypto = require('node:crypto');
const fs = require('node:fs');

const MB = 1024 * 1024;
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const SHA = sha('the rows');
const ROOT = sha('the root');
const vectors = [];
const add = (name, bytes, expect) => {
  const buf = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes, 'utf8');
  vectors.push({ name, bytesB64: buf.toString('base64'), expect: expect.ok ? { ...expect, hash: sha(buf) } : expect });
};
// The four big cases are stored as a recipe, not as bytes (the file stays small). Every test builds the bytes the same
// way and checks them against `sha256` first: gen.kind 'datasets' is {v:1, datasets: count records, the template with
// datasetId "d-<i>"}; gen.kind 'pad' is the JSON of {v:1, datasets:[template]} followed by spaces up to gen.size bytes.
const addGen = (name, gen, expect) => {
  const t = gen.template;
  const text = gen.kind === 'datasets'
    ? cat(Array.from({ length: gen.count }, (_, i) => ({ ...t, datasetId: `d-${i}` })))
    : cat([t]);
  const buf = Buffer.from(gen.kind === 'pad' ? text + ' '.repeat(gen.size - Buffer.byteLength(text)) : text, 'utf8');
  vectors.push({ name, gen, sha256: sha(buf), expect: expect.ok ? { ...expect, hash: sha(buf) } : expect });
};
/** Rows have a root, from 1 to 2000000 of them. */
const rooted = ({ kind = 'rows', rows = 1200 } = {}) => kind === 'rows' && rows >= 1 && rows <= 2000000;
const ds = (id, over) => ({
  datasetId: id,
  title: `Dataset ${id}`,
  description: 'Rows of things.',
  kind: 'rows',
  rows: 1200,
  bytes: 48000,
  fields: [
    { name: 'color', type: 'enum', values: ['red', 'green', 'blue'] },
    { name: 'weight', type: 'number' },
    { name: 'name', type: 'string' },
    { name: 'ok', type: 'boolean' },
  ],
  pricing: { currency: 'VRSC', amount: '0.0005' },
  edition: { number: 3, date: '2026-12-16', sha256: SHA, ...(rooted(over) && { rowsRoot: ROOT }) },
  status: 'active',
  ...over,
});
const cat = (datasets, v = 1) => JSON.stringify({ v, datasets });
const bad = (code, detail) => ({ ok: false, code, detail });
const good = (count) => ({ ok: true, count });
const one = (over) => cat([ds('alpha', over)]);

add('valid_one', cat([ds('alpha')]), good(1));
add('valid_three_terms_retired', cat([
  ds('alpha'),
  ds('beta-2', { status: 'retired', pricing: { currency: 'VRSC', amount: '12.3456' } }),
  ds('g'.repeat(48), { fields: [], rows: 0, bytes: 0, contractTerms: { modes: ['per_request'], unit: 'query', unitPrice: '0.001', capacity: { maxContracts: 10, maxConcurrent: 5 } } }),
]), good(3));
addGen('valid_1000_datasets', { kind: 'datasets', count: 1000, template: ds('x') }, good(1000));
addGen('valid_exactly_1mb', { kind: 'pad', size: MB, template: ds('alpha') }, good(1));
addGen('too_large_1mb_plus_1', { kind: 'pad', size: MB + 1, template: ds('alpha') }, bad('TOO_LARGE', 'the catalog is 1048577 bytes; the limit is 1048576'));
addGen('too_many_1001', { kind: 'datasets', count: 1001, template: ds('x') }, bad('TOO_MANY', 'the catalog lists 1001 datasets; the limit is 1000'));
add('duplicate_id', cat([ds('alpha'), ds('beta'), ds('alpha')]), bad('DUPLICATE_ID', 'datasetId "alpha" appears twice'));
add('id_uppercase', one({ datasetId: 'Alpha' }), bad('BAD_RECORD', 'datasetId must match'));
add('id_trailing_newline', one({ datasetId: 'alpha\n' }), bad('BAD_RECORD', 'datasetId must match'));
add('id_49_chars', one({ datasetId: 'a'.repeat(49) }), bad('BAD_RECORD', 'datasetId must match'));
add('id_empty', one({ datasetId: '' }), bad('BAD_RECORD', 'datasetId must match'));
add('enum_65_values', one({ fields: [{ name: 'c', type: 'enum', values: Array.from({ length: 65 }, (_, i) => `v${i}`) }] }), bad('BAD_RECORD', 'enum values must be a list of at most 64'));
add('enum_64_values_ok', one({ fields: [{ name: 'c', type: 'enum', values: Array.from({ length: 64 }, (_, i) => `v${i}`) }] }), good(1));
add('enum_value_65_chars', one({ fields: [{ name: 'c', type: 'enum', values: ['x'.repeat(65)] }] }), bad('BAD_RECORD', 'enum values must be texts of at most 64 characters'));
add('enum_without_values', one({ fields: [{ name: 'c', type: 'enum' }] }), bad('BAD_RECORD', 'enum values must be a list of at most 64'));
add('fields_33', one({ fields: Array.from({ length: 33 }, (_, i) => ({ name: `f${i}`, type: 'string' })) }), bad('BAD_RECORD', 'fields must be a list of at most 32'));
add('field_unknown_type', one({ fields: [{ name: 'c', type: 'date' }] }), bad('BAD_RECORD', 'fields[0] type must be one of string, number, boolean, enum'));
add('description_1000_ok', one({ description: 'd'.repeat(1000) }), good(1));
add('description_1001', one({ description: 'd'.repeat(1001) }), bad('BAD_RECORD', 'description must be 0 to 1000 characters'));
add('title_81', one({ title: 't'.repeat(81) }), bad('BAD_RECORD', 'title must be 1 to 80 characters'));
add('rows_non_integer', one({ rows: 1.5 }), bad('BAD_RECORD', 'rows must be an integer of 0 or more'));
add('rows_negative', one({ rows: -1 }), bad('BAD_RECORD', 'rows must be an integer of 0 or more'));
add('bytes_string', one({ bytes: '10' }), bad('BAD_RECORD', 'bytes must be an integer of 0 or more'));
add('status_unknown', one({ status: 'paused' }), bad('BAD_RECORD', 'status must be active or retired'));
add('price_off_grid', one({ pricing: { currency: 'VRSC', amount: '0.00015' } }), bad('BAD_RECORD', 'pricing amount must be a decimal text'));
add('price_below_min', one({ pricing: { currency: 'VRSC', amount: '0.00005' } }), bad('BAD_RECORD', 'pricing amount must be a decimal text'));
add('price_zero', one({ pricing: { currency: 'VRSC', amount: '0' } }), bad('BAD_RECORD', 'pricing amount must be a decimal text'));
add('price_number_not_string', one({ pricing: { currency: 'VRSC', amount: 0.001 } }), bad('BAD_RECORD', 'pricing amount must be a decimal text'));
add('contract_terms_invalid', one({ contractTerms: { modes: ['per_request'], unit: 'token', unitPrice: '0.001', capacity: { maxContracts: 10, maxConcurrent: 5 } } }), bad('BAD_RECORD', 'contractTerms do not parse'));
add('unknown_record_key', one({ extra: 1 }), bad('BAD_RECORD', 'datasets[0] has an unknown key "extra"'));
add('bom_prefixed', Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(cat([ds('alpha')]))]), bad('NOT_JSON', 'the catalog is not JSON'));
add('not_utf8', Buffer.concat([Buffer.from('{"v":1,"datasets":[],"x":"'), Buffer.from([0xff, 0xfe]), Buffer.from('"}')]), bad('NOT_JSON', 'the catalog is not UTF-8'));
add('not_json', '{"v":1,', bad('NOT_JSON', 'the catalog is not JSON'));
add('proto_key', `{"v":1,"datasets":[],"__proto__":{"a":1}}`, bad('NOT_JSON', 'the catalog has a forbidden key'));
add('constructor_key', `{"v":1,"datasets":[{"datasetId":"a","constructor":1}]}`, bad('NOT_JSON', 'the catalog has a forbidden key'));
// What version 2 has more is in test/sovdata-catalog-v2.test.ts.
add('version_2', cat([ds('alpha')], 2), { ok: true, count: 1 });
add('version_3', cat([ds('alpha')], 3), bad('BAD_VERSION', 'the catalog version must be 1'));
add('version_missing', JSON.stringify({ datasets: [] }), bad('BAD_VERSION', 'the catalog version must be 1'));
add('datasets_not_array', '{"v":1,"datasets":{}}', bad('BAD_RECORD', 'datasets must be a list'));
add('duplicate_field_name', one({ fields: [{ name: 'color', type: 'string' }, { name: 'color', type: 'number' }] }), bad('BAD_RECORD', 'fields[1] name "color" is declared twice'));
add('rows_1e3', one().replace('"rows":1200', '"rows":1e3'), good(1));
add('rows_negative_zero', one({ rows: 0 }).replace('"rows":0', '"rows":-0'), good(1));
add('rows_1_point_0', one().replace('"rows":1200', '"rows":1.0'), good(1));
add('title_80_four_byte_chars', one({ title: '\u{1F600}'.repeat(80) }), good(1));
add('title_81_four_byte_chars', one({ title: '\u{1F600}'.repeat(81) }), bad('BAD_RECORD', 'title must be 1 to 80 characters'));
add('duplicate_json_key', one().replace('"rows":1200', '"rows":5,"rows":1200'), good(1));
add('unknown_top_level_key', cat([ds('alpha')]).replace('{"v":1,', '{"v":1,"extra":true,'), bad('BAD_RECORD', 'the catalog has an unknown key "extra"'));
add('unknown_field_key', one({ fields: [{ name: 'c', type: 'string', extra: 1 }] }), bad('BAD_RECORD', 'datasets[0].fields[0] has an unknown key "extra"'));
add('unknown_pricing_key', one({ pricing: { currency: 'VRSC', amount: '0.0005', extra: 1 } }), bad('BAD_RECORD', 'datasets[0].pricing has an unknown key "extra"'));
add('contract_terms_null', one({ contractTerms: null }), bad('BAD_RECORD', 'contractTerms do not parse'));
// Final fix wave (M-1): a lone surrogate is unsafe text (it was accepted before the catalog format became public).
add('title_lone_surrogate', one().replace('"title":"Dataset alpha"', '"title":"a\\ud800b"'), bad('BAD_RECORD', 'datasets[0] title has an unsafe character'));
add('empty_catalog_ok', cat([]), good(0));
// Control characters (fix round 1): NUL in any string; other C0 in title, field names and enum values; a description keeps \t \n \r.
add('title_nul', one({ title: 'a\u0000b' }), bad('BAD_RECORD', 'datasets[0] title has an unsafe character'));
add('title_c0_unit_separator', one({ title: 'a\u001fb' }), bad('BAD_RECORD', 'datasets[0] title has an unsafe character'));
add('title_tab', one({ title: 'a\tb' }), bad('BAD_RECORD', 'datasets[0] title has an unsafe character'));
add('description_nul', one({ description: 'a\u0000b' }), bad('BAD_RECORD', 'description has an unsafe character'));
add('description_bell', one({ description: 'a\u0007b' }), bad('BAD_RECORD', 'description has an unsafe character'));
add('description_tab_newline_cr_ok', one({ description: 'a\tb\nc\rd' }), good(1));
add('field_name_nul', one({ fields: [{ name: 'a\u0000b', type: 'string' }] }), bad('BAD_RECORD', 'name has an unsafe character'));
add('field_name_newline', one({ fields: [{ name: 'a\nb', type: 'string' }] }), bad('BAD_RECORD', 'name has an unsafe character'));
add('enum_value_nul', one({ fields: [{ name: 'c', type: 'enum', values: ['ok', 'a\u0000b'] }] }), bad('BAD_RECORD', 'an enum value has an unsafe character'));
add('enum_value_escape_char', one({ fields: [{ name: 'c', type: 'enum', values: ['a\u001bb'] }] }), bad('BAD_RECORD', 'an enum value has an unsafe character'));
add('currency_nul', one({ pricing: { currency: 'VR\u0000SC', amount: '0.0005' } }), bad('BAD_RECORD', 'pricing currency must not have a space at either end'));
// Final fix wave (M-1, ruling 2026-12-15): one unsafe-text rule for title, description, field names and enum values in
// both validators: C0 (a description keeps tab, newline and carriage return), DEL, C1, U+2028/U+2029, the bidi controls
// U+202A-U+202E and U+2066-U+2069, and lone surrogates. NBSP and other printable text stay allowed. The dataset id
// `default` is reserved for a legacy seller's listing and refused in a catalog.
add('title_del', one({ title: 'a\u007fb' }), bad('BAD_RECORD', 'datasets[0] title has an unsafe character'));
add('title_nbsp_ok', one({ title: 'a\u00a0b' }), good(1));
add('title_c1_nel', one({ title: 'a\u0085b' }), bad('BAD_RECORD', 'datasets[0] title has an unsafe character'));
add('title_c1_csi', one({ title: 'a\u009bb' }), bad('BAD_RECORD', 'datasets[0] title has an unsafe character'));
add('title_c1_first', one({ title: 'a\u0080b' }), bad('BAD_RECORD', 'datasets[0] title has an unsafe character'));
add('title_line_separator', one({ title: 'a\u2028b' }), bad('BAD_RECORD', 'datasets[0] title has an unsafe character'));
add('title_paragraph_separator', one({ title: 'a\u2029b' }), bad('BAD_RECORD', 'datasets[0] title has an unsafe character'));
add('title_bidi_lre', one({ title: 'a\u202ab' }), bad('BAD_RECORD', 'datasets[0] title has an unsafe character'));
add('title_bidi_rlo', one({ title: 'a\u202eb' }), bad('BAD_RECORD', 'datasets[0] title has an unsafe character'));
add('title_bidi_lri', one({ title: 'a\u2066b' }), bad('BAD_RECORD', 'datasets[0] title has an unsafe character'));
add('title_bidi_pdi', one({ title: 'a\u2069b' }), bad('BAD_RECORD', 'datasets[0] title has an unsafe character'));
add('title_neighbours_ok', one({ title: 'a\u2027\u202f\u2065\u206ab' }), good(1));
add('title_lone_low_surrogate', one().replace('"title":"Dataset alpha"', '"title":"a\\udc00b"'), bad('BAD_RECORD', 'datasets[0] title has an unsafe character'));
add('title_reversed_pair', one().replace('"title":"Dataset alpha"', '"title":"a\\udc00\\ud800b"'), bad('BAD_RECORD', 'datasets[0] title has an unsafe character'));
add('title_escaped_pair_ok', one().replace('"title":"Dataset alpha"', '"title":"a\\ud83d\\ude00b"'), good(1));
add('description_del', one({ description: 'a\u007fb' }), bad('BAD_RECORD', 'description has an unsafe character'));
add('description_c1', one({ description: 'a\u0085b' }), bad('BAD_RECORD', 'description has an unsafe character'));
add('description_line_separator', one({ description: 'a\u2028b' }), bad('BAD_RECORD', 'description has an unsafe character'));
add('description_bidi_rlo', one({ description: 'a\u202eb' }), bad('BAD_RECORD', 'description has an unsafe character'));
add('description_bidi_fsi', one({ description: 'a\u2068b' }), bad('BAD_RECORD', 'description has an unsafe character'));
add('description_lone_surrogate', one().replace('"description":"Rows of things."', '"description":"a\\ud800"'), bad('BAD_RECORD', 'description has an unsafe character'));
add('field_name_del', one({ fields: [{ name: 'a\u007fb', type: 'string' }] }), bad('BAD_RECORD', 'name has an unsafe character'));
add('field_name_c1', one({ fields: [{ name: 'a\u009fb', type: 'string' }] }), bad('BAD_RECORD', 'name has an unsafe character'));
add('field_name_bidi', one({ fields: [{ name: 'a\u202db', type: 'string' }] }), bad('BAD_RECORD', 'name has an unsafe character'));
add('field_name_paragraph_separator', one({ fields: [{ name: 'a\u2029b', type: 'string' }] }), bad('BAD_RECORD', 'name has an unsafe character'));
add('field_name_lone_surrogate', one().replace('"name":"weight"', '"name":"w\\ud800"'), bad('BAD_RECORD', 'name has an unsafe character'));
add('enum_value_del', one({ fields: [{ name: 'c', type: 'enum', values: ['a\u007f'] }] }), bad('BAD_RECORD', 'an enum value has an unsafe character'));
add('enum_value_c1', one({ fields: [{ name: 'c', type: 'enum', values: ['a\u0090'] }] }), bad('BAD_RECORD', 'an enum value has an unsafe character'));
add('enum_value_bidi', one({ fields: [{ name: 'c', type: 'enum', values: ['a\u2067'] }] }), bad('BAD_RECORD', 'an enum value has an unsafe character'));
add('enum_value_line_separator', one({ fields: [{ name: 'c', type: 'enum', values: ['a\u2028'] }] }), bad('BAD_RECORD', 'an enum value has an unsafe character'));
add('enum_value_lone_surrogate', one().replace('"values":["red","green","blue"]', '"values":["red","\\udfff","blue"]'), bad('BAD_RECORD', 'an enum value has an unsafe character'));
add('id_default', one({ datasetId: 'default' }), bad('BAD_RECORD', 'datasetId "default" is reserved'));
add('id_default_retired', cat([ds('alpha'), ds('default', { status: 'retired' })]), bad('BAD_RECORD', 'datasetId "default" is reserved'));
add('id_default_prefix_ok', one({ datasetId: 'default-2' }), good(1));
// 2B final fix wave (M3): `-` alone is the contract text's "no dataset" (Dataset:-), so no catalog dataset is named it: a
// dataset that could never be contracted is refused where it is published. Two dashes are an id like any other.
add('id_dash_alone', one({ datasetId: '-' }), bad('BAD_RECORD', 'datasetId must match'));
add('id_two_dashes_ok', one({ datasetId: '--' }), good(1));

// The edges of the rules above (2026-12-16).
const field = (over) => one({ fields: [{ name: 'c', type: 'string', ...over }] });
const currency = (text) => one({ pricing: { currency: text, amount: '0.0005' } });
add('id_one_char_ok', one({ datasetId: 'a' }), good(1));
add('title_one_char_ok', one({ title: 'a' }), good(1));
add('title_empty', one({ title: '' }), bad('BAD_RECORD', 'title must be 1 to 80 characters'));
add('title_number', one({ title: 7 }), bad('BAD_RECORD', 'title must be 1 to 80 characters'));
add('description_empty_ok', one({ description: '' }), good(1));
add('field_not_an_object', one({ fields: ['c'] }), bad('BAD_RECORD', 'datasets[0].fields[0] is not an object'));
add('field_name_empty', field({ name: '' }), bad('BAD_RECORD', 'name must be 1 to 64 characters'));
add('field_name_number', field({ name: 7 }), bad('BAD_RECORD', 'name must be 1 to 64 characters'));
add('field_name_64_ok', field({ name: '\u{1F600}'.repeat(64) }), good(1));
add('field_name_65', field({ name: 'n'.repeat(65) }), bad('BAD_RECORD', 'name must be 1 to 64 characters'));
add('field_values_without_enum', field({ values: ['a'] }), bad('BAD_RECORD', 'only an enum has values'));
add('enum_value_empty_ok', field({ type: 'enum', values: [''] }), good(1));
add('enum_value_64_ok', field({ type: 'enum', values: ['\u{1F600}'.repeat(64)] }), good(1));
add('enum_value_number', field({ type: 'enum', values: [7] }), bad('BAD_RECORD', 'enum values must be texts of at most 64 characters'));
add('enum_no_values_ok', field({ type: 'enum', values: [] }), good(1));
add('fields_32_ok', one({ fields: Array.from({ length: 32 }, (_, i) => ({ name: `f${i}`, type: 'string' })) }), good(1));
add('rows_largest_ok', one({ rows: Number.MAX_SAFE_INTEGER }), good(1));
add('rows_too_large', one({ rows: Number.MAX_SAFE_INTEGER + 1 }), bad('BAD_RECORD', 'rows must be an integer of 0 or more'));
add('currency_one_char_ok', currency('V'), good(1));
add('currency_64_ok', currency('V'.repeat(64)), good(1));
add('currency_one_space_ok', currency('Bridge.vETH 2'), good(1));
for (const [what, text] of Object.entries({
  space_first: ' VRSC', space_last: 'VRSC ', only_space: ' ', two_spaces: 'VRSC  2', nbsp: 'VRSC\u00a0', newline: 'VRSC\nPrice: 1', rlo: 'VR\u202eSC', lrm: 'VRSC\u200e', zero_width_space: 'VR\u200bSC',
  five_marks: 'VRSC\u0301\u0301\u0301\u0301\u0301',
})) add(`currency_${what}`, currency(text), bad('BAD_RECORD', 'pricing currency must not have a space at either end'));
add('currency_lone_surrogate', one().replace('"currency":"VRSC"', '"currency":"VR\\ud800"'), bad('BAD_RECORD', 'pricing currency must not have a space at either end'));
add('currency_65', currency('V'.repeat(65)), bad('BAD_RECORD', 'pricing currency must be 1 to 64 characters'));
add('record_not_an_object', cat([null]), bad('BAD_RECORD', 'datasets[0] is not an object'));
add('key_of_64_is_shown_whole', one({ ['k'.repeat(64)]: 1 }), bad('BAD_RECORD', `has an unknown key "${'k'.repeat(64)}"`));

// Kinds, editions and prices for the whole (2026-12-16). A record in the form before them is refused.
const without = (key, over) => one({ [key]: undefined, ...over });
const edition = (over) => one({ edition: { number: 3, date: '2026-12-16', sha256: SHA, rowsRoot: ROOT, ...over } });
const PRICE = { currency: 'VRSC', amount: '25' };
const file = (over) => one({ kind: 'file', rows: 0, fields: [], pricing: undefined, wholePrice: PRICE, fileName: 'field-guide.pdf', mediaType: 'application/pdf', ...over });
const TERMS = { modes: ['per_request'], unit: 'query', unitPrice: '0.001', capacity: { maxContracts: 10, maxConcurrent: 5 } };
add('old_record', without('kind', { edition: undefined }), bad('BAD_RECORD', 'datasets[0] kind must be rows or file'));
add('kind_missing', without('kind'), bad('BAD_RECORD', 'datasets[0] kind must be rows or file'));
add('kind_unknown', one({ kind: 'video' }), bad('BAD_RECORD', 'datasets[0] kind must be rows or file'));
add('kind_list', one({ kind: ['rows'] }), bad('BAD_RECORD', 'datasets[0] kind must be rows or file'));
add('edition_missing', without('edition'), bad('BAD_RECORD', 'datasets[0].edition is not an object'));
add('edition_null', one({ edition: null }), bad('BAD_RECORD', 'datasets[0].edition is not an object'));
add('edition_unknown_key', edition({ note: 'x' }), bad('BAD_RECORD', 'datasets[0].edition has an unknown key "note"'));
add('edition_number_1_ok', edition({ number: 1 }), good(1));
add('edition_number_0', edition({ number: 0 }), bad('BAD_RECORD', 'edition number must be a whole number from 1 to 2147483647'));
add('edition_number_1_point_5', edition({ number: 1.5 }), bad('BAD_RECORD', 'edition number must be a whole number'));
add('edition_number_text', edition({ number: '3' }), bad('BAD_RECORD', 'edition number must be a whole number'));
add('edition_number_missing', edition({ number: undefined }), bad('BAD_RECORD', 'edition number must be a whole number'));
// Junction41 keeps it in a 32-bit column.
add('edition_number_largest_ok', edition({ number: 2147483647 }), good(1));
add('edition_number_too_large', edition({ number: 2147483648 }), bad('BAD_RECORD', 'edition number must be a whole number'));
add('edition_date_29_february_ok', edition({ date: '2028-02-29' }), good(1));
add('edition_date_29_february_none', edition({ date: '2026-02-29' }), bad('BAD_RECORD', 'edition date must be a day as YYYY-MM-DD'));
add('edition_date_29_february_1900', edition({ date: '1900-02-29' }), bad('BAD_RECORD', 'edition date must be a day as YYYY-MM-DD'));
add('edition_date_31_april', edition({ date: '2026-04-31' }), bad('BAD_RECORD', 'edition date must be a day as YYYY-MM-DD'));
add('edition_date_31_december_ok', edition({ date: '2026-12-31' }), good(1));
add('edition_date_32_december', edition({ date: '2026-12-32' }), bad('BAD_RECORD', 'edition date must be a day as YYYY-MM-DD'));
add('edition_date_day_0', edition({ date: '2026-12-00' }), bad('BAD_RECORD', 'edition date must be a day as YYYY-MM-DD'));
add('edition_date_month_0', edition({ date: '2026-00-10' }), bad('BAD_RECORD', 'edition date must be a day as YYYY-MM-DD'));
add('edition_date_month_13', edition({ date: '2026-13-01' }), bad('BAD_RECORD', 'edition date must be a day as YYYY-MM-DD'));
add('edition_date_year_1000_ok', edition({ date: '1000-01-01' }), good(1));
add('edition_date_year_9999_ok', edition({ date: '9999-12-31' }), good(1));
add('edition_date_year_0', edition({ date: '0000-01-01' }), bad('BAD_RECORD', 'edition date must be a day as YYYY-MM-DD'));
add('edition_date_with_time', edition({ date: '2026-12-16T00:00:00Z' }), bad('BAD_RECORD', 'edition date must be a day as YYYY-MM-DD'));
add('edition_date_short', edition({ date: '2026-1-1' }), bad('BAD_RECORD', 'edition date must be a day as YYYY-MM-DD'));
add('edition_date_newline', edition({ date: '2026-12-16\n' }), bad('BAD_RECORD', 'edition date must be a day as YYYY-MM-DD'));
add('edition_date_list', edition({ date: ['2026-12-16'] }), bad('BAD_RECORD', 'edition date must be a day as YYYY-MM-DD'));
add('edition_sha256_capitals', edition({ sha256: SHA.toUpperCase() }), bad('BAD_RECORD', 'edition sha256 must be 64 lower-case hex digits'));
add('edition_sha256_63', edition({ sha256: SHA.slice(1) }), bad('BAD_RECORD', 'edition sha256 must be 64 lower-case hex digits'));
add('edition_sha256_65', edition({ sha256: `${SHA}0` }), bad('BAD_RECORD', 'edition sha256 must be 64 lower-case hex digits'));
add('edition_sha256_list', edition({ sha256: [SHA] }), bad('BAD_RECORD', 'edition sha256 must be 64 lower-case hex digits'));
add('edition_sha256_missing', edition({ sha256: undefined }), bad('BAD_RECORD', 'edition sha256 must be 64 lower-case hex digits'));
add('rows_root_ok', edition({ rowsRoot: ROOT }), good(1));
add('rows_root_bad', edition({ rowsRoot: ROOT.slice(2) }), bad('BAD_RECORD', 'edition rowsRoot must be 64 lower-case hex digits'));
add('rows_root_null', edition({ rowsRoot: null }), bad('BAD_RECORD', 'edition rowsRoot must be 64 lower-case hex digits'));
add('rows_root_over_2000000_ok', one({ rows: 2000000, edition: { number: 3, date: '2026-12-16', sha256: SHA, rowsRoot: ROOT } }), good(1));
add('rows_root_over_2000001', one({ rows: 2000001, edition: { number: 3, date: '2026-12-16', sha256: SHA, rowsRoot: ROOT } }), bad('BAD_RECORD', 'edition rowsRoot is for 1 to 2000000 rows'));
add('rows_root_over_none', one({ rows: 0, edition: { number: 3, date: '2026-12-16', sha256: SHA, rowsRoot: ROOT } }), bad('BAD_RECORD', 'edition rowsRoot is for 1 to 2000000 rows'));
add('rows_2000001_without_root_ok', one({ rows: 2000001 }), good(1));
// Without a root nobody can tell an invented row from a real one, so a seller can't leave it out.
const noRoot = { number: 3, date: '2026-12-16', sha256: SHA };
for (const n of [1, 1200, 2000000]) add(`rows_${n}_without_root`, one({ rows: n, edition: noRoot }), bad('BAD_RECORD', 'datasets[0] edition needs a rowsRoot: only a dataset of 0 rows, or of more than 2000000, has none'));
add('retired_without_root', one({ status: 'retired', edition: noRoot }), bad('BAD_RECORD', 'datasets[0] edition needs a rowsRoot'));
add('whole_only_without_root', one({ pricing: undefined, wholePrice: PRICE, edition: noRoot }), bad('BAD_RECORD', 'datasets[0] edition needs a rowsRoot'));
// The whole can be bought only if there is something to deliver, and not more than a delivery holds.
const whole = (over) => one({ wholePrice: PRICE, ...over });
add('whole_price_100mb_ok', whole({ bytes: 104857600 }), good(1));
add('whole_price_over_100mb', whole({ bytes: 104857601 }), bad('BAD_RECORD', 'datasets[0] wholePrice is for 1 to 104857600 bytes'));
add('whole_price_0_bytes', whole({ bytes: 0 }), bad('BAD_RECORD', 'datasets[0] wholePrice is for 1 to 104857600 bytes'));
add('whole_price_1_byte_and_row_ok', whole({ bytes: 1, rows: 1 }), good(1));
add('whole_price_0_rows', whole({ rows: 0 }), bad('BAD_RECORD', 'datasets[0] wholePrice is for 1 row or more'));
add('whole_price_0_rows_retired', whole({ rows: 0, status: 'retired' }), bad('BAD_RECORD', 'datasets[0] wholePrice is for 1 row or more'));
add('rows_price_0_rows_0_bytes_ok', one({ rows: 0, bytes: 0 }), good(1));
add('rows_price_over_100mb_ok', one({ bytes: 104857601 }), good(1));
add('file_100mb_ok', file({ bytes: 104857600 }), good(1));
add('file_over_100mb', file({ bytes: 104857601 }), bad('BAD_RECORD', 'datasets[0] wholePrice is for 1 to 104857600 bytes'));
add('file_0_bytes', file({ bytes: 0 }), bad('BAD_RECORD', 'datasets[0] wholePrice is for 1 to 104857600 bytes'));
add('whole_price_only_ok', without('pricing', { wholePrice: PRICE }), good(1));
add('both_prices_ok', one({ wholePrice: PRICE }), good(1));
add('no_price', without('pricing'), bad('BAD_RECORD', 'datasets[0] needs a price: pricing, wholePrice or both'));
add('pricing_null', one({ pricing: null, wholePrice: PRICE }), bad('BAD_RECORD', 'datasets[0].pricing is not an object'));
add('whole_price_null', one({ wholePrice: null }), bad('BAD_RECORD', 'datasets[0].wholePrice is not an object'));
add('whole_price_unknown_key', one({ wholePrice: { ...PRICE, extra: 1 } }), bad('BAD_RECORD', 'datasets[0].wholePrice has an unknown key "extra"'));
add('whole_price_off_grid', one({ wholePrice: { currency: 'VRSC', amount: '0.00005' } }), bad('BAD_RECORD', 'wholePrice amount must be a decimal text'));
add('whole_price_currency_empty', one({ wholePrice: { currency: '', amount: '1' } }), bad('BAD_RECORD', 'wholePrice currency must be 1 to 64 characters'));
add('two_currencies', one({ wholePrice: { currency: 'VRSCTEST', amount: '25' } }), bad('BAD_RECORD', 'datasets[0] pricing and wholePrice must be in one currency'));
const price = (amount) => one({ pricing: { currency: 'VRSC', amount } });
add('price_highest_ok', price('9999999999.9999'), good(1));
add('price_11_digits', price('10000000000'), bad('BAD_RECORD', 'pricing amount must be a decimal text'));
// A price has one form, because the terms a buyer signs repeat it.
add('price_trailing_zero', price('0.0010'), bad('BAD_RECORD', 'pricing amount must be a decimal text'));
add('price_point_zero', price('2.0'), bad('BAD_RECORD', 'pricing amount must be a decimal text'));
add('price_leading_zero', price('02'), bad('BAD_RECORD', 'pricing amount must be a decimal text'));
add('price_newline', price('0.001\n'), bad('BAD_RECORD', 'pricing amount must be a decimal text'));
add('price_list', price(['0.001']), bad('BAD_RECORD', 'pricing amount must be a decimal text'));
add('contract_terms_32mb_ok', one({ contractTerms: TERMS, bytes: 33554432 }), good(1));
add('contract_terms_over_32mb', one({ contractTerms: TERMS, bytes: 33554433 }), bad('BAD_RECORD', 'datasets[0] contractTerms are for datasets of at most 33554432 bytes'));
add('over_32mb_without_contract_terms_ok', one({ bytes: 33554433 }), good(1));
// Contract terms may hold keys that nobody reads, nested in any way. How deep a program can follow differs, so the rule sets a bound.
const deep = (n) => one({ contractTerms: { ...TERMS, more: 0 } }).replace('"more":0', `"more":${'['.repeat(n)}${']'.repeat(n)}`);
add('nested_32_ok', deep(28), good(1));
add('nested_33', deep(29), bad('NOT_JSON', 'the catalog is nested too deeply'));
add('proto_key_in_contract_terms', one({ contractTerms: { ...TERMS, more: 0 } }).replace('"more":0', '"more":[{"__proto__":1}]'), bad('NOT_JSON', 'the catalog has a forbidden key'));
add('key_unreadable', one({ ['a\u0000b\u202e'.padEnd(100, 'c')]: 1 }), bad('BAD_RECORD', `datasets[0] has an unknown key "a\\u0000b\\u202e${'c'.repeat(60)}\u2026"`));
add('file_ok', file(), good(1));
// A file's name ends as its type does, in any case. The name is what a buyer double-clicks.
const ENDINGS = {
  'application/pdf': ['.pdf'], 'application/epub+zip': ['.epub'], 'text/plain': ['.txt'], 'text/markdown': ['.md', '.markdown'], 'text/csv': ['.csv'], 'application/json': ['.json'],
};
for (const [mediaType, endings] of Object.entries(ENDINGS)) {
  const reason = `fileName must end in ${endings.join(' or ')}`;
  const named = (fileName) => file({ mediaType, fileName });
  for (const end of endings) {
    add(`file_name_ends_${end.slice(1)}_ok`, named(`a${end}`), good(1));
    add(`file_name_ends_${end.slice(1)}_in_capitals_ok`, named(`a${end.toUpperCase()}`), good(1));
    add(`file_name_ends_${end.slice(1)}_then_exe`, named(`a${end}.exe`), bad('BAD_RECORD', reason));
    add(`file_name_ends_${end.slice(1)}_without_point`, named(`a${end.slice(1)}`), bad('BAD_RECORD', reason));
  }
  const other = mediaType === 'application/pdf' ? '.epub' : '.pdf';
  add(`file_name_${mediaType.replace('/', '_')}_named_${other.slice(1)}`, named(`a${other}`), bad('BAD_RECORD', reason));
}
add('file_name_setup_exe', file({ fileName: 'setup.exe' }), bad('BAD_RECORD', 'fileName must end in .pdf'));
add('file_name_no_ending', file({ fileName: 'guide' }), bad('BAD_RECORD', 'fileName must end in .pdf'));
add('file_name_mixed_case_ok', file({ fileName: 'Guide.Pdf' }), good(1));
add('file_name_exe_pdf_ok', file({ fileName: 'a.exe.pdf' }), good(1));
// The Kelvin sign and the long s become k and s when a program ignores case in the wrong way.
add('file_name_kelvin_sign', file({ mediaType: 'text/markdown', fileName: 'a.mar\u212adown' }), bad('BAD_RECORD', 'fileName must end in .md or .markdown'));
add('file_name_long_s', file({ mediaType: 'application/json', fileName: 'a.j\u017fon' }), bad('BAD_RECORD', 'fileName must end in .json'));
add('file_with_pricing', file({ pricing: PRICE }), bad('BAD_RECORD', 'datasets[0] is a file, and a file has no pricing'));
add('file_with_contract_terms', file({ contractTerms: TERMS }), bad('BAD_RECORD', 'datasets[0] is a file, and a file has no contractTerms'));
add('file_with_rows_root', file({ edition: { number: 3, date: '2026-12-16', sha256: SHA, rowsRoot: ROOT } }), bad('BAD_RECORD', 'datasets[0] is a file, and a file has no rowsRoot'));
add('file_without_whole_price', file({ wholePrice: undefined }), bad('BAD_RECORD', 'datasets[0] is a file, and a file needs a wholePrice'));
add('file_with_rows', file({ rows: 1 }), bad('BAD_RECORD', 'datasets[0] is a file, and a file has 0 rows and no fields'));
add('file_with_fields', file({ fields: [{ name: 'c', type: 'string' }] }), bad('BAD_RECORD', 'datasets[0] is a file, and a file has 0 rows and no fields'));
add('file_without_fields', file({ fields: undefined }), bad('BAD_RECORD', 'fields must be a list of at most 32'));
add('media_type_missing', file({ mediaType: undefined }), bad('BAD_RECORD', 'mediaType must be one of application/pdf,'));
for (const [i, type] of ['text/html', 'application/PDF', 'text/plain; charset=utf-8', 'image/svg+xml', ['application/pdf']].entries()) {
  add(`media_type_bad_${i + 1}`, file({ mediaType: type }), bad('BAD_RECORD', 'mediaType must be one of application/pdf,'));
}
add('file_name_missing', file({ fileName: undefined }), bad('BAD_RECORD', 'fileName must be 1 to 120 characters'));
add('file_name_empty', file({ fileName: '' }), bad('BAD_RECORD', 'fileName must be 1 to 120 characters'));
add('file_name_one_char', file({ fileName: 'a' }), bad('BAD_RECORD', 'fileName must end in .pdf'));
add('file_name_120_ok', file({ fileName: 'n'.repeat(116) + '.pdf' }), good(1));
// 240 bytes: file systems stop at 255, and a browser adds " (1)".
add('file_name_240_bytes_ok', file({ fileName: '\u82f9'.repeat(78) + 'ab.pdf' }), good(1));
add('file_name_241_bytes', file({ fileName: '\u82f9'.repeat(78) + 'abc.pdf' }), bad('BAD_RECORD', 'fileName must be at most 240 bytes in UTF-8'));
add('file_name_120_of_4_bytes', file({ fileName: '\u{1F600}'.repeat(116) + '.pdf' }), bad('BAD_RECORD', 'fileName must be at most 240 bytes in UTF-8'));
add('file_name_121', file({ fileName: '\u{1F600}'.repeat(117) + '.pdf' }), bad('BAD_RECORD', 'fileName must be 1 to 120 characters'));
add('file_name_spaces_and_dots_ok', file({ fileName: "Field guide, 2nd ed. (v2) & 'more' #1 100%.pdf" }), good(1));
add('file_name_four_marks_ok', file({ fileName: '\u1019\u103c\u102d\u102f\u1037.pdf' }), good(1));
add('file_name_two_marks_ok', file({ fileName: 'Vie\u0302\u0323t \u82f9\u679c.pdf' }), good(1));
for (const [what, name] of Object.entries({
  slash: 'etc/x.pdf', backslash: 'a\\b.pdf', leading_dot: '.profile', parent: '..', nul: 'a.pdf\u0000.txt', newline: 'a\nb.pdf', tab: 'a\tb.pdf', del: 'a\u007f.pdf',
  c1: 'a\u0085.pdf', line_separator: 'a\u2028.pdf', rlo: 'a\u202efdp.exe', lri: 'a\u2066.pdf', lrm: 'a\u200e.pdf', rlm: 'a\u200f.pdf', alm: 'a\u061c.pdf',
  colon: 'a:b.pdf', star: 'a*.pdf', question_mark: 'a?.pdf', quote: 'a".pdf', less: 'a<.pdf', greater: 'a>.pdf', bar: 'a|b.pdf',
  space_first: ' a.pdf', space_last: 'a.pdf ', two_spaces: 'a.pdf  .pdf', nbsp: 'a\u00a0b.pdf', zero_width_joiner: 'a\u200db.pdf', blank_letter: 'a\u3164.pdf', five_marks: 'a\u0301\u0301\u0301\u0301\u0301.pdf',
})) add(`file_name_${what}`, file({ fileName: name }), bad('BAD_RECORD', 'fileName must not start with a dot'));
add('file_name_lone_surrogate', file().replace('"field-guide.pdf"', '"a\\ud800.pdf"'), bad('BAD_RECORD', 'fileName must not start with a dot'));
add('rows_with_file_name', one({ fileName: 'a.csv' }), bad('BAD_RECORD', 'datasets[0] is not a file, and only a file has a fileName and a mediaType'));
add('rows_with_media_type', one({ mediaType: 'text/csv' }), bad('BAD_RECORD', 'datasets[0] is not a file, and only a file has a fileName and a mediaType'));
add('fault_in_the_second_record', cat([ds('alpha'), ds('beta', { edition: undefined })]), bad('BAD_RECORD', 'datasets[1].edition is not an object'));

fs.writeFileSync(process.argv[2], `${JSON.stringify(vectors, null, 1)}\n`);
