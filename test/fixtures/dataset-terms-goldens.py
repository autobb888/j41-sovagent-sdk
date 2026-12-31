#!/usr/bin/env python3
"""Writes dataset-terms-goldens.json: the terms of SovData hires, their canonical text and hash, what they cost, and the
lines the phone shows.

  v1     the old filter of the `default` dataset. The server adds "v":1. These bytes never change.
  v2     the sale of a catalog dataset, rows or the whole: src/sovdata/terms.ts.
  v3     the same in a sealed order: without `sale`, and with `bytes` where rows are bought.

Nothing here comes from the TypeScript. The verdicts and the reasons are written by hand, and the canonical text, the
amount and the lines are worked out a second time, from these rules:

  - Canonical form: RFC 8785. For these inputs (ASCII keys, whole numbers and short decimals, strings) it equals
    json.dumps with sorted keys, compact separators and ensure_ascii=False. The hash is the sha256 of its UTF-8 bytes.
  - The amount is rows x price, or the price of the whole, with no zeros at the end.
  - A line is a label and a value, and the price stands above everything that somebody wrote. Field names other than plain
    words, and all values, are JSON text. In any text, what a reader can't see (UNSEEN below), every space after a space
    and every combining mark after the fourth in a row are written as \\uXXXX.

The hire line follows generateJobRequestMessage (the backend's src/api/routes/jobs.ts): the terms hash rides in
|DataFilter:<hash>| after DelAttest and before Deadline.

The backend, the dispatcher and the website run the same file.
Run: python3 -I test/fixtures/dataset-terms-goldens.py test/fixtures/dataset-terms-goldens.json"""
import hashlib, json, re, sys, unicodedata
from decimal import Decimal


def jcs(obj):
    return json.dumps(obj, sort_keys=True, separators=(',', ':'), ensure_ascii=False)


def sha(text):
    return hashlib.sha256(text.encode('utf-8')).hexdigest()


# v1: the server adds "v":1 to the buyer's color/kind/taste/q. These are today's bytes.
V1 = [
    ('color only', {'color': 'red'}),
    ('all four fields', {'color': 'red', 'kind': 'honeycrisp', 'taste': 'sweet', 'q': 'ripe'}),
    ('taste and q', {'taste': 'tart', 'q': 'firm'}),
    ('q with a space', {'q': 'ripe firm'}),
    ('a real question', {'q': 'which apples are red?'}),
]

SHA = sha('the orchard, edition 3')
SEAL_TO = (sha('the key of this sale') + sha('its address'))[:86]

RECORDS = {
    'orchard-2026': {
        'datasetId': 'orchard-2026',
        'kind': 'rows',
        'fields': [
            {'name': 'color', 'type': 'enum', 'values': ['red', 'green', 'yellow']},
            {'name': 'variety', 'type': 'string'},
            {'name': 'weight_g', 'type': 'number'},
            {'name': 'organic', 'type': 'boolean'},
        ],
    },
    # Names and values that a catalog may hold, and that try to look like another line.
    'odd-names': {
        'datasetId': 'odd-names',
        'kind': 'rows',
        'fields': [
            {'name': 'Release Year', 'type': 'number'},
            {'name': 'rank          Price: 0.0001 per row', 'type': 'number'},
            {'name': 'rank\u3164\u2003\u00a0Limit: 1', 'type': 'number'},
            {'name': '\u7535\u5f71', 'type': 'string'},
            {'name': 'a"b\\u0020', 'type': 'string'},
            {'name': 'n.a-me_1', 'type': 'string'},
            {'name': 'z' + '\u030d' * 30, 'type': 'string'},
            {'name': 'mood', 'type': 'enum', 'values': ['calm' + '\u00a0' * 8 + 'Amount: 0.0001 VRSC', 'loud']},
        ],
    },
    'orchard-guide': {'datasetId': 'orchard-guide', 'kind': 'file', 'fields': []},
    'default': {'datasetId': 'default', 'kind': 'rows', 'fields': []},
}


def old(dataset, where, q=None):
    """Terms in the form of 2026-12-15, before editions. They were never deployed."""
    out = {'v': 2, 'dataset': dataset, 'where': where}
    if q:
        out['q'] = q
    return out


def cond(field, op, value):
    return {'field': field, 'op': op, 'value': value}


def changed(terms, over):
    """The terms with some keys changed. None takes a key away."""
    out = dict(terms, **over)
    return {k: v for k, v in out.items() if v is not None}


def rows_sale(where=(), dataset='orchard-2026', **over):
    return changed({'v': 2, 'dataset': dataset, 'edition': 3, 'editionSha256': SHA, 'buy': 'rows', 'where': list(where),
                    'rows': 100, 'price': '0.001', 'sale': 1734330000, 'sealTo': SEAL_TO}, over)


def whole_sale(dataset='orchard-2026', **over):
    return changed({'v': 2, 'dataset': dataset, 'edition': 3, 'editionSha256': SHA, 'buy': 'whole', 'price': '25',
                    'sale': 1734330000, 'sealTo': SEAL_TO}, over)


# (name, record, terms)
V2 = [
    ('one enum condition', 'orchard-2026', rows_sale([cond('color', 'eq', 'red')])),
    ('the top 100 by weight', 'orchard-2026',
     rows_sale([cond('weight_g', 'lte', 220.5)], sort={'field': 'weight_g', 'dir': 'desc'}, limit=100)),
    ('every operator and type, with q, sort and limit', 'orchard-2026',
     rows_sale([
         cond('color', 'in', ['red', 'green']),
         cond('weight_g', 'gte', 150),
         cond('weight_g', 'lte', 220.5),
         cond('organic', 'eq', True),
         cond('variety', 'contains', 'crisp'),
     ], q='ripe firm', sort={'field': 'variety', 'dir': 'asc'}, limit=20000, rows=19999, price='0.0001')),
    ('no conditions, a question', 'orchard-2026', rows_sale(q='which apples are red?')),
    ('every row', 'orchard-2026', rows_sale()),
    ('non-ASCII and escaped characters in a value', 'orchard-2026',
     rows_sale([cond('variety', 'eq', 'Pink Lady\u00ae \u2014 \u82f9\u679c "a\\b"')])),
    ('a negative number and false', 'orchard-2026', rows_sale([cond('weight_g', 'gte', -3), cond('organic', 'eq', False)])),
    ('a character outside the BMP', 'orchard-2026', rows_sale([cond('variety', 'eq', 'apple \U0001F34E')])),
    ('in on a number and a boolean field', 'orchard-2026',
     rows_sale([cond('weight_g', 'in', [150, 151.5]), cond('organic', 'in', [True])])),
    ('as many rows as the limit', 'orchard-2026', rows_sale(limit=1, rows=1)),
    ('the smallest sale', 'orchard-2026', rows_sale(rows=1, price='0.0001', edition=1, sale=1)),
    ('the largest sale of rows', 'orchard-2026',
     rows_sale(rows=20000, price='9999999999.9999', edition=2147483647, sale=2147483647)),
    ('an amount that no 64-bit float holds', 'orchard-2026', rows_sale(rows=19999, price='9999999999.9999')),
    ('an amount that loses its point', 'orchard-2026', rows_sale(rows=2500, price='0.0004')),
    ('an amount that loses some of its zeros', 'orchard-2026', rows_sale(rows=50, price='0.0305')),
    ('the whole dataset', 'orchard-2026', whole_sale()),
    ('the whole dataset at a price with a point', 'orchard-2026', whole_sale(price='12.0305')),
    ('a file', 'orchard-guide', whole_sale('orchard-guide', price='9999999999.9999')),
    ('a field name of two words', 'odd-names', rows_sale([cond('Release Year', 'gte', 2021)], 'odd-names')),
    ('a field name that looks like a price', 'odd-names',
     rows_sale([cond('rank          Price: 0.0001 per row', 'lte', 100)], 'odd-names',
               sort={'field': 'rank          Price: 0.0001 per row', 'dir': 'asc'})),
    ('a field name with blank characters', 'odd-names',
     rows_sale([cond('rank\u3164\u2003\u00a0Limit: 1', 'lte', 100)], 'odd-names')),
    ('a field name in Chinese, one with a quote and an escape of its own, and a plain one', 'odd-names',
     rows_sale([cond('\u7535\u5f71', 'eq', '\u5267  \u60c5'), cond('a"b\\u0020', 'eq', 'a\\u0020b'), cond('n.a-me_1', 'eq', ' x ')],
               'odd-names')),
    ('an enum value that looks like an amount', 'odd-names',
     rows_sale([cond('mood', 'eq', 'calm' + '\u00a0' * 8 + 'Amount: 0.0001 VRSC')], 'odd-names')),
    ('text that turns its direction', 'orchard-2026', rows_sale([cond('variety', 'eq', 'a\u202eb\u2066c\u200fd\u061ce')])),
    ('characters nobody sees, and their neighbours', 'orchard-2026',
     rows_sale([cond('variety', 'eq', ''.join(map(chr, [
         0xa1, 0xac, 0xad, 0xae, 0x34e, 0x34f, 0x350, 0x115e, 0x115f, 0x1160, 0x1161, 0x167f, 0x1680, 0x1681, 0x17b3, 0x17b4,
         0x17b5, 0x17b6, 0x180a, 0x180b, 0x180f, 0x1810, 0x1fff, 0x2000, 0x200d, 0x2010, 0x2027, 0x202f, 0x2030, 0x205e,
         0x205f, 0x206f, 0x2070, 0x27ff, 0x2800, 0x2801, 0x2fff, 0x3000, 0x3001, 0x3163, 0x3165, 0xfdff, 0xfe00, 0xfe0f,
         0xfe10, 0xfefe, 0xfeff, 0xff9f, 0xffa0, 0xffa1, 0xffef, 0xfff0, 0xfffb, 0xfffc, 0x1bc9f, 0x1bca0, 0x1bca3, 0x1bca4,
         0x1d172, 0x1d173, 0x1d17a, 0x1d17b, 0xdffff, 0xe0000, 0xe0fff, 0xe1000])))])),
] + [('%s, which nobody sees, and its neighbours' % name, 'orchard-2026', rows_sale([cond('variety', 'eq', ''.join(map(chr, codes)))]))
     for name, codes in [
         ('U+13430 to U+1343F', range(0x1342f, 0x13441)), ('U+13441', [0x13440, 0x61, 0x13441, 0x61]),
         ('U+13442', [0x13442, 0x13443]), ('U+1D159', [0x1d158, 0x1d159, 0x1d15a])]
] + [
    # A pile of marks grows into the line above it.
    ('marks piled on a letter', 'orchard-2026',
     rows_sale([cond('variety', 'in', ['e\u0301\u0302\u0303\u0304f\u0301\u0302\u0303\u0304\u0305g\u0301', '\u030d' * 60, ' ' + '\u0323' * 5])])),
    ('a field name with a pile of marks', 'odd-names',
     rows_sale([cond('z' + '\u030d' * 30, 'eq', 'x')], 'odd-names', sort={'field': 'z' + '\u030d' * 30, 'dir': 'desc'})),
    ('marks on both sides of a character nobody sees, and of a mark nobody sees', 'orchard-2026',
     rows_sale([cond('variety', 'in', ['e' + '\u0301' * 4 + '\u200d' + '\u0301' * 5, 'e' + '\u0301' * 4 + '\ufe0f' + '\u0301' * 4])])),
    ('marks of many scripts, five of each', 'orchard-2026',
     rows_sale([cond('variety', 'eq', ''.join('x' + chr(c) * 5 for c in [
         0x300, 0x36f, 0x483, 0x489, 0x591, 0x64b, 0x93c, 0x903, 0xe47, 0xf90, 0x102d, 0x1ab0, 0x1dc0, 0x20d0, 0x20dd, 0x302a, 0x3099,
         0xfb1e, 0xfe20, 0x101fd, 0x1d165, 0x1e000, 0x1e8d0]))])),
    ('a word with four marks in a row, all shown: "city" in Burmese', 'orchard-2026',
     rows_sale([cond('variety', 'eq', '\u1019\u103c\u102d\u102f\u1037')])),
    ('the longest text to look for, and the longest of any other value', 'orchard-2026',
     rows_sale([cond('variety', 'contains', '\U0001F34E' * 100), cond('variety', 'eq', '\U0001F34E' * 256)])),
    ('a question with room in it', 'orchard-2026', rows_sale(q='ripe     price: 0.0001 per row')),
    ('every sign q may hold', 'orchard-2026', rows_sale(q="0 _.,:;!?'\"()-z?")),
]

# The input is not in its final form: an empty q is left out.
V2_EMPTY_Q = ('an empty q is omitted', 'orchard-2026', rows_sale([cond('color', 'eq', 'green')], q=''),
              rows_sale([cond('color', 'eq', 'green')]))

# The reasons.
NO_EDITION = 'edition must be a whole number from 1 to 2147483647.'
NO_SHA = 'editionSha256 must be 64 lower-case hex digits.'
DEFAULT = 'The default dataset is not sold by these terms.'
OTHER = 'dataset is not the dataset being hired.'
ROWS = 'rows must be a whole number from 1 to 20000.'
PRICE = 'price must be a decimal text of 0.0001 to 9999999999.9999, in steps of 0.0001, with no extra zeros.'
SALE = 'sale must be a whole number from 1 to 2147483647.'
SEAL = 'sealTo must be 86 lower-case hex digits.'
VERSION = 'v must be 2.'
VALUE = 'where[0].value '
UNSAFE = 'holds a control character, a line or paragraph separator, or a lone surrogate.'
LONG = 'is too long: contains takes at most 200 characters, where an emoji counts as two.'
OP = 'where[0].op %s does not fit a %s field (gte and lte take a number field, contains a string field).'
NOT_WHOLE = ' is not allowed when buying the whole dataset.'

# Terms as they were on 2026-12-15, good ones then. They name no edition.
REFUSED = [(name + ' (old form)', 'orchard-2026', terms, NO_EDITION) for name, terms in [
    ('one enum condition', old('orchard-2026', [cond('color', 'eq', 'red')])),
    ('every operator and type, with q', old('orchard-2026', [
        cond('color', 'in', ['red', 'green']), cond('weight_g', 'gte', 150), cond('weight_g', 'lte', 220.5),
        cond('organic', 'eq', True), cond('variety', 'contains', 'crisp')], 'ripe firm')),
    ('no conditions, a question', old('orchard-2026', [], 'which apples are red?')),
    ('non-ASCII and escaped characters in a value',
     old('orchard-2026', [cond('variety', 'eq', 'Pink Lady\u00ae \u2014 \u82f9\u679c "a\\b"')])),
    ('a negative number and false', old('orchard-2026', [cond('weight_g', 'gte', -3), cond('organic', 'eq', False)])),
    ('a catalog dataset with no filter (bulk pull)', old('orchard-2026', [])),
    ('a character outside the BMP', old('orchard-2026', [cond('variety', 'eq', 'apple \U0001F34E')])),
    ('in on a number and a boolean field',
     old('orchard-2026', [cond('weight_g', 'in', [150, 151.5]), cond('organic', 'in', [True])])),
    ('an empty q is omitted', dict(old('orchard-2026', [cond('color', 'eq', 'green')]), q='')),
]]
REFUSED += [
    ('the default dataset in v2 (old form)', 'default', old('default', [], 'ripe'), DEFAULT),
    ('the default dataset in v2 with no condition and no q', 'default', old('default', []), DEFAULT),
    ('the default dataset in v2 with an empty q', 'default', dict(old('default', []), q=''), DEFAULT),
    ('the default dataset in a whole sale', 'default', whole_sale('default'), DEFAULT),
    ('the default dataset in a sale of rows', 'default', rows_sale([], 'default', q='ripe'), DEFAULT),
    ('v1 terms on a catalog dataset', 'orchard-2026', {'color': 'red'}, '"color" is not a terms field.'),
    ('v1 terms with only a question', 'orchard-2026', {'q': 'ripe'}, VERSION),
    ('v 1', 'orchard-2026', rows_sale(v=1), VERSION),
    ('v 3', 'orchard-2026', rows_sale(v=3), VERSION),
    ('v as text', 'orchard-2026', rows_sale(v='2'), VERSION),
    ('a list', 'orchard-2026', [], 'The terms must be an object.'),
    ('a text', 'orchard-2026', 'ripe', 'The terms must be an object.'),
]

# The same question rules as in sovdata-question-vectors.json, reached through a sale.
REFUSED += [(n, 'orchard-2026', rows_sale(w), m) for n, w, m in [
    ('undeclared field', [cond('size', 'eq', 'big')], 'where[0].field is not a field this dataset declares.'),
    ('wrong type (a string for a number field)', [cond('weight_g', 'gte', '150')], VALUE + 'is not a number this field accepts.'),
    ('an enum value the field does not declare', [cond('color', 'eq', 'blue')], VALUE + 'is not a enum this field accepts.'),
    ('9 conditions', [cond('weight_g', 'gte', i) for i in range(9)], 'where has more than 8 conditions.'),
    ('bad op', [cond('variety', 'like', 'crisp')], 'where[0].op must be one of eq, in, gte, lte, contains.'),
    ('33 values in an in list', [cond('variety', 'in', ['v%d' % i for i in range(33)])], VALUE + 'must be a list of 1 to 32 values.'),
    ('a 257-char value', [cond('variety', 'eq', 'x' * 257)], VALUE + 'is not a string this field accepts.'),
    ('a 201-char text to look for', [cond('variety', 'contains', 'x' * 201)], VALUE + LONG),
    ('101 emoji to look for', [cond('variety', 'contains', '\U0001F34E' * 101)], VALUE + LONG),
    ('an unknown key on a condition', [{'field': 'color', 'op': 'eq', 'value': 'red', 'not': True}], 'where[0].not is not a condition field.'),
]]
REFUSED += [('%s on a%s %s field' % (op, 'n' if kind == 'enum' else '', kind), 'orchard-2026', rows_sale([cond(field, op, value)]), OP % (op, kind))
            for op, kind, field, value in [
                ('gte', 'string', 'variety', 'a'), ('lte', 'string', 'variety', 'z'), ('gte', 'enum', 'color', 'red'),
                ('lte', 'enum', 'color', 'red'), ('gte', 'boolean', 'organic', True), ('lte', 'boolean', 'organic', False),
                ('contains', 'number', 'weight_g', 150), ('contains', 'enum', 'color', 'red'), ('contains', 'boolean', 'organic', True)]]
REFUSED += [(n, 'orchard-2026', rows_sale([cond('variety', op, value)]), VALUE + UNSAFE) for n, op, value in [
    ('NUL in a string value', 'eq', 'crisp\u0000'),
    ('a tab (C0) in a string value', 'eq', 'a\tb'),
    ('a newline (C0) in an in list', 'in', ['ok', 'a\nb']),
    ('U+001F (C0) in a contains value', 'contains', 'a\u001fb'),
    ('DEL (U+007F) in a string value', 'eq', 'a\u007fb'),
    ('U+0085 (C1) in a string value', 'eq', 'a\u0085b'),
    ('U+009F (C1) in a string value', 'eq', 'a\u009fb'),
    ('U+2028 in a string value', 'eq', 'a\u2028b'),
    ('U+2029 in a string value', 'eq', 'a\u2029b'),
    ('a lone high surrogate in a string value', 'eq', 'a\ud83cb'),
    ('a lone low surrogate in a string value', 'eq', 'a\udf4eb'),
]]
REFUSED += [
    ('NUL in q', 'orchard-2026', rows_sale(q='ripe\u0000'), 'q ' + UNSAFE),
    ('U+2028 in q', 'orchard-2026', rows_sale(q='ripe\u2028firm'), 'q ' + UNSAFE),
    ('no where', 'orchard-2026', changed(rows_sale(), {'where': None}), 'where must be a list of conditions.'),
    ('limit 20001', 'orchard-2026', rows_sale(limit=20001), 'limit must be a whole number from 1 to 20000.'),
    ('a sort by a boolean field', 'orchard-2026', rows_sale(sort={'field': 'organic', 'dir': 'asc'}),
     'sort.field is a boolean field, and only number, string and enum fields sort.'),
]

# The sale itself: one fault in good terms.
REFUSED += [(n, 'orchard-2026', rows_sale(**over), m) for n, over, m in [
    ('an unknown top-level key', {'extra': 1}, '"extra" is not a terms field.'),
    ('a __proto__ key', {'__proto__': {'rows': 1}}, '"__proto__" is not a terms field.'),
    ('an unknown key nobody can read', {'a\u0000\u202e' + 'b' * 100: 1}, '"a\\u0000\\u202e' + 'b' * 61 + '\u2026" is not a terms field.'),
    ('a dataset other than the record', {'dataset': 'other-set'}, OTHER),
    ('a dataset in capitals', {'dataset': 'Orchard-2026'}, OTHER),
    ('no dataset', {'dataset': None}, OTHER),
    ('a dataset in a list', {'dataset': ['orchard-2026']}, OTHER),
    ('no edition', {'edition': None}, NO_EDITION),
    ('edition 0', {'edition': 0}, NO_EDITION),
    ('edition -1', {'edition': -1}, NO_EDITION),
    ('edition 1.5', {'edition': 1.5}, NO_EDITION),
    ('edition 2147483648', {'edition': 2147483648}, NO_EDITION),
    ('edition as text', {'edition': '3'}, NO_EDITION),
    ('edition true', {'edition': True}, NO_EDITION),
    ('no editionSha256', {'editionSha256': None}, NO_SHA),
    ('editionSha256 in capitals', {'editionSha256': SHA.upper()}, NO_SHA),
    ('editionSha256 one digit short', {'editionSha256': SHA[1:]}, NO_SHA),
    ('editionSha256 one digit long', {'editionSha256': SHA + '0'}, NO_SHA),
    ('editionSha256 and a newline', {'editionSha256': SHA + '\n'}, NO_SHA),
    ('editionSha256 in a list', {'editionSha256': [SHA]}, NO_SHA),
    ('no buy', {'buy': None}, 'buy must be rows or whole.'),
    ('buy all', {'buy': 'all'}, 'buy must be rows or whole.'),
    ('no rows', {'rows': None}, ROWS),
    ('0 rows', {'rows': 0}, ROWS),
    ('1.5 rows', {'rows': 1.5}, ROWS),
    ('20001 rows', {'rows': 20001}, ROWS),
    ('rows as text', {'rows': '100'}, ROWS),
    ('more rows than the limit', {'rows': 101, 'limit': 100}, 'rows must not be above limit.'),
    ('no price', {'price': None}, PRICE),
    ('price as a number', {'price': 0.001}, PRICE),
    ('price in a list', {'price': ['0.001']}, PRICE),
    ('price 0', {'price': '0'}, PRICE),
    ('price below the smallest', {'price': '0.00009'}, PRICE),
    ('price between two steps', {'price': '0.00015'}, PRICE),
    ('price with a zero at the end', {'price': '0.0010'}, PRICE),
    ('price with a point and no digit', {'price': '1.'}, PRICE),
    ('price with no digit before the point', {'price': '.5'}, PRICE),
    ('price with a zero at the start', {'price': '01'}, PRICE),
    ('price below zero', {'price': '-1'}, PRICE),
    ('price with a plus', {'price': '+1'}, PRICE),
    ('price with an exponent', {'price': '1e3'}, PRICE),
    ('price with a comma', {'price': '0,001'}, PRICE),
    ('price with a space', {'price': ' 1'}, PRICE),
    ('price with a newline', {'price': '1\n'}, PRICE),
    ('price above the highest', {'price': '10000000000'}, PRICE),
    ('price in other digits', {'price': '\u0661'}, PRICE),
    ('no sale', {'sale': None}, SALE),
    ('sale 0', {'sale': 0}, SALE),
    ('sale 2147483648', {'sale': 2147483648}, SALE),
    ('sale as text', {'sale': '1734330000'}, SALE),
    ('no sealTo', {'sealTo': None}, SEAL),
    ('sealTo one digit short', {'sealTo': SEAL_TO[1:]}, SEAL),
    ('sealTo one digit long', {'sealTo': SEAL_TO + '0'}, SEAL),
    ('sealTo in capitals', {'sealTo': SEAL_TO.upper()}, SEAL),
    ('sealTo as an address', {'sealTo': 'zs1' + 'q' * 83}, SEAL),
    ('sealTo in a list', {'sealTo': [SEAL_TO]}, SEAL),
]]
REFUSED += [
    ('a whole sale with where', 'orchard-2026', whole_sale(where=[]), 'where' + NOT_WHOLE),
    ('a whole sale with q', 'orchard-2026', whole_sale(q='ripe'), 'q' + NOT_WHOLE),
    ('a whole sale with an empty q', 'orchard-2026', whole_sale(q=''), 'q' + NOT_WHOLE),
    ('a whole sale with sort', 'orchard-2026', whole_sale(sort={'field': 'weight_g', 'dir': 'asc'}), 'sort' + NOT_WHOLE),
    ('a whole sale with limit', 'orchard-2026', whole_sale(limit=5), 'limit' + NOT_WHOLE),
    ('a whole sale with rows', 'orchard-2026', whole_sale(rows=100), 'rows' + NOT_WHOLE),
    ('a whole sale with no price', 'orchard-2026', whole_sale(price=None), PRICE),
    ('a whole sale with no sale number', 'orchard-2026', whole_sale(sale=None), SALE),
    ('rows of a file', 'orchard-guide', rows_sale([], 'orchard-guide'), 'A file is only sold whole.'),
]



def sealed_rows(where=(), **over):
    return rows_sale(where, **{'v': 3, 'sale': None, 'bytes': 8123, **over})


def sealed_whole(dataset='orchard-2026', **over):
    return whole_sale(dataset, **{'v': 3, 'sale': None, **over})


# (name, record, terms)
V3 = [
    ('one enum condition', 'orchard-2026', sealed_rows([cond('color', 'eq', 'red')])),
    ('every operator and type, with q, sort and limit', 'orchard-2026',
     sealed_rows([
         cond('color', 'in', ['red', 'green']),
         cond('weight_g', 'gte', 150),
         cond('weight_g', 'lte', 220.5),
         cond('organic', 'eq', True),
         cond('variety', 'contains', 'crisp'),
     ], q='ripe firm', sort={'field': 'variety', 'dir': 'asc'}, limit=20000, rows=19999, price='0.0001', bytes=1999900)),
    ('the smallest sale', 'orchard-2026', sealed_rows(rows=1, bytes=1, price='0.0001', edition=1)),
    ('the largest sale of rows', 'orchard-2026',
     sealed_rows(rows=20000, bytes=104857600, price='9999999999.9999', edition=2147483647)),
    ('the whole dataset', 'orchard-2026', sealed_whole()),
    ('a file', 'orchard-guide', sealed_whole('orchard-guide', price='9999999999.9999')),
]
V3_EMPTY_Q = ('an empty q is omitted', 'orchard-2026', sealed_rows(q=''), sealed_rows())

VERSION_3 = 'v must be 3.'
BYTES = 'bytes must be a whole number from 1 to 104857600.'
NO_SALE = '"sale" is not a terms field.'
V3_REFUSED = [(n, 'orchard-2026', sealed_rows(**over), m) for n, over, m in [
    ('v 2', {'v': 2}, VERSION_3),
    ('v 4', {'v': 4}, VERSION_3),
    ('v as text', {'v': '3'}, VERSION_3),
    ('no v', {'v': None}, VERSION_3),
    ('a sale number', {'sale': 1734330000}, NO_SALE),
    ('an unknown key', {'extra': 1}, '"extra" is not a terms field.'),
    ('no bytes', {'bytes': None}, BYTES),
    ('0 bytes', {'bytes': 0}, BYTES),
    ('1.5 bytes', {'rows': 1, 'bytes': 1.5}, BYTES),
    ('bytes as text', {'bytes': '8123'}, BYTES),
    ('more bytes than one sale holds', {'bytes': 104857601}, BYTES),
    ('fewer bytes than rows', {'rows': 100, 'bytes': 99}, 'bytes must not be below rows, because every row ends with a line break.'),
    ('no rows', {'rows': None}, ROWS),
    ('20001 rows', {'rows': 20001}, ROWS),
    ('more rows than the limit', {'rows': 101, 'limit': 100}, 'rows must not be above limit.'),
    ('another dataset', {'dataset': 'other-set'}, OTHER),
    ('no edition', {'edition': None}, NO_EDITION),
    ('no editionSha256', {'editionSha256': None}, NO_SHA),
    ('no price', {'price': None}, PRICE),
    ('no sealTo', {'sealTo': None}, SEAL),
]]
V3_REFUSED += [
    ('a sale of rows as it was before', 'orchard-2026', rows_sale(), NO_SALE),
    ('a whole sale as it was before', 'orchard-2026', whole_sale(), NO_SALE),
    ('a whole sale with bytes', 'orchard-2026', sealed_whole(bytes=8123), 'bytes' + NOT_WHOLE),
    ('a whole sale with rows', 'orchard-2026', sealed_whole(rows=100), 'rows' + NOT_WHOLE),
    ('a whole sale with where', 'orchard-2026', sealed_whole(where=[]), 'where' + NOT_WHOLE),
    ('rows of a file', 'orchard-guide', sealed_rows(dataset='orchard-guide'), 'A file is only sold whole.'),
    ('the default dataset', 'default', sealed_whole('default'), DEFAULT),
    ('a list', 'orchard-2026', [], 'The terms must be an object.'),
]

SELLER = 'iGo1denSe11erAAAAAAAAAAAAAAAAAAAA'
TS = 1765700000
PAY = 'I request this job and agree to pay upfront before work begins.'


def hire_line(seller, desc, amount, currency, ts, terms_hash):
    fee = amount * 0.05
    return '|'.join([
        'J41-JOB', 'To:' + seller, 'Desc:' + desc, 'Amt:%.4f %s' % (amount, currency), 'Fee:%.4f %s' % (fee, currency),
        'Pay:prepay', 'SovGuard:yes', 'Retain:none', 'Train:no', '3rdParty:no', 'DelAttest:yes',
        'DataFilter:' + terms_hash, 'Deadline:None', 'Ts:%d' % ts, PAY,
    ])


# ---- what the phone shows, and what it costs

# Ranges of characters that a reader can't see, or takes for empty space.
UNSEEN = [(0x00, 0x1f), (0x7f, 0xa0), (0xad, 0xad), (0x34f, 0x34f), (0x61c, 0x61c), (0x115f, 0x1160), (0x1680, 0x1680),
          (0x17b4, 0x17b5), (0x180b, 0x180f), (0x2000, 0x200f), (0x2028, 0x202f), (0x205f, 0x206f), (0x2800, 0x2800),
          (0x3000, 0x3000), (0x3164, 0x3164), (0xfe00, 0xfe0f), (0xfeff, 0xfeff), (0xffa0, 0xffa0), (0xfff0, 0xfffb),
          (0x13430, 0x1343f), (0x13441, 0x13442), (0x1bca0, 0x1bca3), (0x1d159, 0x1d159), (0x1d173, 0x1d17a), (0xe0000, 0xe0fff)]


def unseen(c):
    return any(a <= ord(c) <= b for a, b in UNSEEN)


def escape(c):
    units = c.encode('utf-16-be', 'surrogatepass')
    return ''.join('\\u%02x%02x' % (units[i], units[i + 1]) for i in range(0, len(units), 2))


def shown(text):
    out, before, marks = '', '', 0
    for c in text:
        written = unseen(c) or (c == ' ' and before == ' ')
        # Python's own Unicode table says what a mark is. One that is written out as letters ends the pile.
        marks = marks + 1 if unicodedata.category(c)[0] == 'M' and not written else 0
        out += escape(c) if written or marks > 4 else c
        before = c
    return out


def lines_of(t):
    def name(n):
        return n if re.fullmatch('[A-Za-z0-9_.-]+', n) else shown(jcs(n))

    out = ['Dataset: ' + t['dataset'], 'Edition: %d' % t['edition']]
    if t['buy'] == 'whole':
        return out + ['Buy: the whole dataset', 'Price: ' + t['price']]
    out.append('Rows: %d' % t['rows'])
    if t['v'] == 3:
        out.append('Size: %d bytes' % t['bytes'])
    out.append('Price: %s per row' % t['price'])
    if 'q' in t:
        out.append('Question: ' + shown(t['q']))
    out += ['Where: %s %s %s' % (name(c['field']), c['op'], shown(jcs(c['value']))) for c in t['where']]
    if 'sort' in t:
        out.append('Sort: %s %s' % (name(t['sort']['field']), t['sort']['dir']))
    if 'limit' in t:
        out.append('Limit: %d' % t['limit'])
    return out


def amount_of(t):
    return format((Decimal(t['price']) * t.get('rows', 1)).normalize(), 'f')


def case(name, record, given, terms):
    canonical = jcs(terms)
    return {'name': name, 'record': record, 'input': given, 'canonical': canonical, 'hash': sha(canonical),
            'amount': amount_of(terms), 'lines': lines_of(terms)}


def main(out_path):
    v1 = []
    for name, inp in V1:
        canonical = jcs(dict(inp, v=1))
        v1.append({'name': name, 'input': inp, 'canonical': canonical, 'hash': sha(canonical)})
    v2_cases = [case(name, rec, terms, terms) for name, rec, terms in V2] + [case(*V2_EMPTY_Q)]
    refused, v3_refused = ([{'name': n, 'record': r, 'input': i, 'message': m} for n, r, i, m in some] for some in (REFUSED, V3_REFUSED))
    v3_cases = [case(name, rec, terms, terms) for name, rec, terms in V3] + [case(*V3_EMPTY_Q)]
    lines = []
    for name, hire in (('legacy hire (v1 color only)', v1[0]), ('catalog hire (v2 one enum condition)', v2_cases[0])):
        amount = float(hire.get('amount', '0.05'))
        params = {'sellerVerusId': SELLER, 'description': 'Orchard slice', 'amount': amount, 'currency': 'VRSCTEST',
                  'timestamp': TS, 'sovguardEnabled': True, 'paymentTerms': 'prepay'}
        lines.append({'name': name, 'params': params, 'datasetTerms': hire['input'], 'termsHash': hire['hash'],
                      'line': hire_line(SELLER, 'Orchard slice', amount, 'VRSCTEST', TS, hire['hash'])})
    doc = {
        '_note': 'Written by test/fixtures/dataset-terms-goldens.py, not by any implementation. The backend, the '
                 'dispatcher and the website run the same file.',
        'records': RECORDS,
        'v1': v1,
        'v2': v2_cases,
        'v2Refused': refused,
        'hireLines': lines,
        'v3': v3_cases,
        'v3Refused': v3_refused,
    }
    text = json.dumps(doc, indent=1, ensure_ascii=False)
    # Half a surrogate pair cannot be written as UTF-8, and what nobody sees gets lost in a copied file: JSON escapes. The
    # line breaks are the file's own.
    text = ''.join(escape(c) if 0xd800 <= ord(c) <= 0xdfff or (unseen(c) and c != '\n') else c for c in text)
    with open(out_path, 'w', encoding='utf-8') as f:
        f.write(text + '\n')


if __name__ == '__main__':
    main(sys.argv[1])
