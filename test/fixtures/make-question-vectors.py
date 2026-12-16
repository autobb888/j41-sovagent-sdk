#!/usr/bin/env python3
"""Writes sovdata-question-vectors.json: questions on one small table, and the answer each must give.

A second implementation, written from the rules below and not from src/sovdata/question.ts, so the two check each other.
Rows and questions are kept as the JSON text that is sent, because how a number is written is part of what is tested.

  - A row is a line holding one JSON object. Of duplicate keys the last one counts. Row numbers start at 0.
  - A column counts only if the row has it and its value has the declared type. Nothing is converted.
  - Numbers are 64-bit floats; one too large for that counts as missing.
  - eq and in compare exactly. gte and lte include the bound. contains ignores case.
  - q is searched, ignoring case, in the row's string and enum columns, each on its own.
  - Sort: numbers by value, text by UTF-16 code units, missing values last both ways, ties by row number.
    The limit comes after the sort.
  - The canonical text is RFC 8785 over {dataset, edition, ...question}; the hash is its sha256.

Lower case is each language's own, and its table grows with Unicode. So no letter here may have a lower case that differs
between Unicode versions, and two programs can disagree about a letter that one of them doesn't know yet.

Run: python3 -I test/fixtures/make-question-vectors.py test/fixtures/sovdata-question-vectors.json"""
import hashlib
import json
import math
import re
import sys
from decimal import Decimal

DATASET = 'na-movies-2021'
EDITION = 3
FIELDS = [
    {'name': 'rank', 'type': 'number'},
    {'name': 'title', 'type': 'string'},
    {'name': 'genre', 'type': 'enum', 'values': ['drama', 'comedy', 'Sci-Fi', '\u5267\u60c5']},
    {'name': 'seen', 'type': 'boolean'},
    {'name': 'score', 'type': 'number'},
    {'name': 'note', 'type': 'string'},
    {'name': '__proto__', 'type': 'string'},
    {'name': 'constructor', 'type': 'string'},
]

ROWS = [
    r'{"rank":1,"title":"The Power of the Dog","genre":"drama","seen":true,"score":7.5,"note":"slow and sure"}',
    r'{"rank":2,"title":"Free Guy","genre":"comedy","seen":false,"score":7.5}',
    r'{"rank":3,"title":"Dune","genre":"Sci-Fi","seen":true,"score":8}',
    r'{"rank":4,"title":"dune","genre":"Sci-Fi","seen":false,"score":8.0,"note":"in lower case"}',
    r'{"rank":5,"title":"DUNE","genre":"Sci-Fi","seen":true,"score":80e-1,"note":null}',
    r'{"rank":100,"title":"A hundred","genre":"drama","score":1e2}',
    r'{"rank":1e2,"title":"A hundred, as 1e2","genre":"comedy","score":100}',
    r'{"rank":100.0,"title":"A hundred, as 100.0","score":"100"}',
    r'{"rank":"100","title":"A hundred, as text","genre":"drama","score":true}',
    r'{"rank":null,"title":"No rank at all","score":7.50}',
    r'{"title":"The rank is missing","genre":"comedy","score":null}',
    r'{}',
    r'{"rank":12345678901234567890,"title":"Past 2^53"}',
    r'{"rank":12345678901234567891,"title":"Past 2^53, one more"}',
    r'{"rank":12345678901234580000,"title":"Past 2^53, another number"}',
    r'{"rank":-12345678901234567890,"title":"Far below zero"}',
    r'{"rank":1e999,"title":"Too large for a number","score":-1e999}',
    r'{"rank":-0,"title":"Minus zero"}',
    r'{"rank":0,"title":"Zero"}',
    r'{"rank":1,"rank":50,"title":"Two ranks"}',
    r'{"rank":50,"title":"Two ranks, the last one text","rank":"50"}',
    r'{"rank":7,"\u0072ank":50,"title":"Two ranks, one key escaped"}',
    '{ "rank" :\t50 ,   "title":"Odd   spacing"  ,"seen" : false }',
    '{"rank":60,"title":"\U0001f600"}',
    r'{"rank":60,"title":"\ud83d\ude00"}',
    '{"rank":60,"title":"\uff5e"}',
    r'{"rank":60,"title":"\ud83d"}',
    '{"rank":61,"title":"\u039f\u0394\u039f\u03a3"}',
    '{"rank":61,"title":"\u03bf\u03b4\u03bf\u03c2"}',
    '{"rank":61,"title":"\u03bf\u03b4\u03bf\u03c3"}',
    '{"rank":62,"title":"\u0130stanbul","note":"caf\u00e9"}',
    '{"rank":62,"title":"300 \u212a","note":"cafe\u0301"}',
    r'{"rank":[3],"title":["Dune"],"genre":["drama"],"seen":0}',
    r'{"rank":{"n":3},"title":{"en":"Dune"},"genre":"horror","seen":1}',
    r'{"rank":-2.5,"title":"","genre":"DRAMA","seen":"true"}',
    '{"rank":0.1,"title":"One tenth","genre":"\u5267\u60c5","seen":null}',
    r'{"rank":63,"title":"Own names","__proto__":"a column","constructor":"another column"}',
    r'{"rank":63,"__proto__":{"title":"Dune"},"constructor":7}',
    r'{"rank":64,"title":"A column nobody declared","secret":"hidden words"}',
    '{"rank":65,"title":"A line separator:\u2028here"}',
]


def rows_question(where='[]', rest=''):
    return '{"buy":"rows","where":%s%s}' % (where, rest)


def one(field, op, value, rest=''):
    return rows_question('[{"field":"%s","op":"%s","value":%s}]' % (field, op, value), rest)


def sort(field, direction, limit=None):
    return ',"sort":{"field":"%s","dir":"%s"}' % (field, direction) + ('' if limit is None else ',"limit":%s' % limit)


QUESTIONS = [
    ('the whole dataset', '{"buy":"whole"}'),
    ('every row', rows_question()),
    ('keys in another order, an empty q', '{"q":"","where":[],"buy":"rows"}'),
    # eq
    ('eq, a number however it is written', one('rank', 'eq', '100')),
    ('eq, 1e2 is 100', one('rank', 'eq', '1e2')),
    ('eq, a number past 2^53 equals its neighbour', one('rank', 'eq', '12345678901234567891')),
    ('eq, minus zero is zero', one('rank', 'eq', '-0')),
    ('eq, the last of two keys counts', one('rank', 'eq', '50')),
    ('eq, the first of two keys does not', one('rank', 'eq', '7')),
    ('eq, text is exact', one('title', 'eq', '"Dune"')),
    ('eq, empty text', one('title', 'eq', '""')),
    ('eq, an emoji raw or escaped', one('title', 'eq', r'"\ud83d\ude00"')),
    ('eq, accents are not joined', one('note', 'eq', '"caf\u00e9"')),
    ('eq, an enum value', one('genre', 'eq', '"drama"')),
    ('eq, true', one('seen', 'eq', 'true')),
    ('eq, false', one('seen', 'eq', 'false')),
    ('eq, a column named __proto__', one('__proto__', 'eq', '"a column"')),
    ('eq, a column named constructor', one('constructor', 'eq', '"another column"')),
    # in
    ('in, numbers', one('rank', 'in', '[1,50,12345678901234567890,-2.5]')),
    ('in, text', one('title', 'in', '["dune","DUNE","not there"]')),
    ('in, enum values', one('genre', 'in', '["comedy","\u5267\u60c5"]')),
    ('in, a boolean', one('seen', 'in', '[false]')),
    ('in, 32 values', one('rank', 'in', '[%s]' % ','.join(str(n) for n in range(32)))),
    ('in, how numbers are written', one('score', 'in', '[1e21,123456789012345678901,1e-6,0.0000001,5e-324,1.7976931348623157e308,0.10,-0.0,100.0,4.35]')),
    # gte, lte
    ('gte includes the bound', one('rank', 'gte', '100')),
    ('lte includes the bound', one('rank', 'lte', '2')),
    ('gte, below every number', one('rank', 'gte', '-1.7976931348623157e308')),
    ('lte, above every number', one('rank', 'lte', '1.7976931348623157e308')),
    ('gte and lte, a range', rows_question('[{"field":"rank","op":"gte","value":0},{"field":"rank","op":"lte","value":4}]')),
    # contains
    ('contains, any case', one('title', 'contains', '"DUN"')),
    ('contains, empty text is any text', one('title', 'contains', '""')),
    ('contains, an emoji', one('title', 'contains', '"\U0001f600"')),
    ('contains, a sigma at the end of a word', one('title', 'contains', '"\u0394\u039f\u03a3"')),
    ('contains, a sigma alone', one('title', 'contains', '"\u03a3"')),
    ('contains, a dotted capital I', one('title', 'contains', '"\u0130"')),
    ('contains, a plain i is not a dotted one', one('title', 'contains', '"istanbul"')),
    ('contains, the Kelvin sign is a k', one('title', 'contains', '"300 k"')),
    ('contains, a column that is only inherited', one('constructor', 'contains', '""')),
    ('contains, 256 characters of two units each', one('title', 'contains', '"%s"' % ('\U0001f600' * 256))),
    # several conditions, q
    ('eight conditions, all of them', rows_question('[%s]' % ','.join(
        ['{"field":"rank","op":"gte","value":%d}' % n for n in range(-5, 1)]
        + ['{"field":"genre","op":"eq","value":"Sci-Fi"}', '{"field":"seen","op":"eq","value":true}']))),
    ('q in any text column, any case', rows_question('[]', ',"q":"sure"')),
    ('q in an enum column, also a value nobody declared', rows_question('[]', ',"q":"dra"')),
    ('q in horror', rows_question('[]', ',"q":"horror"')),
    ('q does not run over two columns', rows_question('[]', ',"q":"guycomedy"')),
    ('q does not search an undeclared column', rows_question('[]', ',"q":"hidden"')),
    ('q does not search text in a number column', rows_question('[]', ',"q":"50"')),
    ('q does not search a list or an object', rows_question('[]', ',"q":"dune"')),
    ('q and a condition', one('seen', 'eq', 'true', ',"q":"dune"')),
    # sort
    ('sort a number up', rows_question('[]', sort('rank', 'asc'))),
    ('sort a number down', rows_question('[]', sort('rank', 'desc'))),
    ('sort text up, by UTF-16 code units', rows_question('[]', sort('title', 'asc'))),
    ('sort text down', rows_question('[]', sort('title', 'desc'))),
    ('sort an enum up', rows_question('[]', sort('genre', 'asc'))),
    ('sort an enum down', rows_question('[]', sort('genre', 'desc'))),
    ('sort a column named __proto__', rows_question('[]', sort('__proto__', 'asc', 3))),
    ('limit at a tie, up', rows_question('[]', sort('score', 'asc', 2))),
    ('limit at a tie, down', rows_question('[]', sort('score', 'desc', 4))),
    ('limit reaches the rows with no value', rows_question('[]', sort('score', 'desc', 10))),
    ('limit with no sort', rows_question('[]', ',"limit":3')),
    ('limit past the last row, written 2e4', rows_question('[]', ',"limit":2e4')),
    ('conditions, q, sort and limit together', one('rank', 'lte', '1e2', ',"q":"a",' + sort('title', 'desc', 5)[1:])),
]

REFUSED = [
    ('not an object', '[]'),
    ('null', 'null'),
    ('no buy', '{"where":[]}'),
    ('another buy', '{"buy":"all","where":[]}'),
    ('whole with a condition list', '{"buy":"whole","where":[]}'),
    ('whole with a limit', '{"buy":"whole","limit":5}'),
    ('an unknown key', rows_question('[]', ',"price":"0.001"')),
    ('a __proto__ key', rows_question('[]', ',"__proto__":{"limit":1}')),
    ('no where', '{"buy":"rows"}'),
    ('where is not a list', rows_question('{"field":"rank"}')),
    ('9 conditions', rows_question('[%s]' % ','.join(['{"field":"rank","op":"gte","value":1}'] * 9))),
    ('a condition that is not an object', rows_question('["rank"]')),
    ('an unknown key in a condition', rows_question('[{"field":"rank","op":"eq","value":1,"not":true}]')),
    ('a field nobody declared', one('secret', 'eq', '"x"')),
    ('an inherited name is not a field', one('toString', 'eq', '"x"')),
    ('an op nobody knows', one('title', 'like', '"x"')),
    ('gte on a string', one('title', 'gte', '"a"')),
    ('lte on an enum', one('genre', 'lte', '"drama"')),
    ('contains on an enum', one('genre', 'contains', '"dra"')),
    ('contains on a number', one('rank', 'contains', '1')),
    ('the second condition is named', rows_question('[{"field":"rank","op":"eq","value":1},{"field":"seen","op":"gte","value":true}]')),
    ('text for a number', one('rank', 'gte', '"150"')),
    ('a number too large to be one', one('rank', 'lte', '1e999')),
    ('null for text', one('title', 'eq', 'null')),
    ('text for a boolean', one('seen', 'eq', '"true"')),
    ('an enum value nobody declared', one('genre', 'eq', '"horror"')),
    ('257 characters', one('title', 'eq', '"%s"' % ('x' * 257))),
    ('a control character', one('title', 'eq', r'"a\u0000"')),
    ('a C1 control character in a list', one('title', 'in', r'["ok","a\u0085"]')),
    ('a line separator', one('title', 'contains', r'"a\u2028b"')),
    ('a lone surrogate', one('title', 'eq', r'"a\ud83d"')),
    ('in without a list', one('rank', 'in', '1')),
    ('in with an empty list', one('rank', 'in', '[]')),
    ('in with 33 values', one('rank', 'in', '[%s]' % ','.join(['1'] * 33))),
    ('in with one wrong value', one('rank', 'in', '[1,"2"]')),
    ('eq with a list', one('rank', 'eq', '[1]')),
    ('q with capitals', rows_question('[]', ',"q":"Dune"')),
    ('q of 201 characters', rows_question('[]', ',"q":"%s"' % ('a' * 201))),
    ('q with a newline', rows_question('[]', r',"q":"dune\n"')),
    ('q is null', rows_question('[]', ',"q":null')),
    ('sort is not an object', rows_question('[]', ',"sort":"rank"')),
    ('an unknown key in sort', rows_question('[]', ',"sort":{"field":"rank","dir":"asc","nulls":"first"}')),
    ('sort by a field nobody declared', rows_question('[]', sort('secret', 'asc'))),
    ('sort by a boolean', rows_question('[]', sort('seen', 'asc'))),
    ('sort with no direction', rows_question('[]', ',"sort":{"field":"rank"}')),
    ('sort another way', rows_question('[]', sort('rank', 'ASC'))),
    ('limit 0', rows_question('[]', ',"limit":0')),
    ('limit 20001', rows_question('[]', ',"limit":20001')),
    ('limit 1.5', rows_question('[]', ',"limit":1.5')),
    ('limit as text', rows_question('[]', ',"limit":"5"')),
    ('limit true', rows_question('[]', ',"limit":true')),
]


def no_constant(name):
    raise ValueError(name + ' is not JSON')


def read_json(text):
    """JSON as the rules read it: every number a 64-bit float, the last of two keys, no NaN or Infinity."""
    return json.loads(text, parse_int=float, parse_constant=no_constant)


def read_row(line):
    """The row in these bytes, or None."""
    try:
        row = read_json(line.decode('utf-8'))
    except ValueError:
        return None
    return row if isinstance(row, dict) else None


# ---- the rules for a question

OPS = ['eq', 'in', 'gte', 'lte', 'contains']
Q = re.compile(r'''[a-z0-9](?:[a-z0-9 _.,:;!?'"()-]{0,198}[a-z0-9?!])?''')
UNSAFE = 'holds a control character, a line or paragraph separator, or a lone surrogate.'


class Refused(Exception):
    pass


def is_number(v):
    return isinstance(v, float) and math.isfinite(v)


def unsafe(s):
    # A surrogate pair is one character by now, so any surrogate left is alone.
    return any(c < 0x20 or 0x7f <= c <= 0x9f or c in (0x2028, 0x2029) or 0xd800 <= c <= 0xdfff for c in map(ord, s))


def value_fits(v, field):
    if field['type'] == 'string':
        return isinstance(v, str) and len(v) <= 256
    if field['type'] == 'enum':
        return isinstance(v, str) and v in field['values']
    if field['type'] == 'number':
        return is_number(v)
    return isinstance(v, bool)


def check_condition(c, at, fields):
    if not isinstance(c, dict):
        raise Refused(at + ' must be {field, op, value}.')
    for key in c:
        if key not in ('field', 'op', 'value'):
            raise Refused('%s.%s is not a condition field.' % (at, key))
    name = c.get('field')
    field = fields.get(name) if isinstance(name, str) else None
    if field is None:
        raise Refused(at + '.field is not a field this dataset declares.')
    op, value = c.get('op'), c.get('value')
    if op not in OPS:
        raise Refused(at + '.op must be one of eq, in, gte, lte, contains.')
    kind = field['type']
    if (op in ('gte', 'lte') and kind != 'number') or (op == 'contains' and kind != 'string'):
        raise Refused('%s.op %s does not fit a %s field (gte and lte take a number field, contains a string field).' % (at, op, kind))
    listed = op == 'in' and isinstance(value, list)
    if listed and len(value) > 32:
        raise Refused(at + '.value must be a list of 1 to 32 values.')
    if any(isinstance(v, str) and unsafe(v) for v in (value if listed else [value])):
        raise Refused('%s.value %s' % (at, UNSAFE))
    if op == 'in':
        if not listed or not value:
            raise Refused(at + '.value must be a list of 1 to 32 values.')
        if not all(value_fits(v, field) for v in value):
            raise Refused('%s.value holds a value that is not a %s this field accepts.' % (at, kind))
    elif not value_fits(value, field):
        raise Refused('%s.value is not a %s this field accepts.' % (at, kind))
    return {'field': name, 'op': op, 'value': value}


def check_question(asked, field_list):
    """The question rebuilt from its checked parts. Raises Refused with the reason."""
    fields = {f['name']: f for f in field_list}
    if not isinstance(asked, dict):
        raise Refused('The question must be an object.')
    buy = asked.get('buy')
    if buy not in ('rows', 'whole'):
        raise Refused('buy must be rows or whole.')
    if buy == 'whole':
        for key in asked:
            if key != 'buy':
                raise Refused(key + ' is not allowed when buying the whole dataset.')
        return {'buy': 'whole'}
    for key in asked:
        if key not in ('buy', 'where', 'q', 'sort', 'limit'):
            raise Refused(key + ' is not a question field.')
    where = asked.get('where')
    if not isinstance(where, list):
        raise Refused('where must be a list of conditions.')
    if len(where) > 8:
        raise Refused('where has more than 8 conditions.')
    out = {'buy': 'rows', 'where': [check_condition(c, 'where[%d]' % i, fields) for i, c in enumerate(where)]}
    if 'q' in asked and asked['q'] != '':
        q = asked['q']
        if isinstance(q, str) and unsafe(q):
            raise Refused('q ' + UNSAFE)
        if not isinstance(q, str) or not Q.fullmatch(q):
            raise Refused('q is not a valid question.')
        out['q'] = q
    if 'sort' in asked:
        by = asked['sort']
        if not isinstance(by, dict):
            raise Refused('sort must be {field, dir}.')
        for key in by:
            if key not in ('field', 'dir'):
                raise Refused('sort.%s is not a sort field.' % key)
        name = by.get('field')
        field = fields.get(name) if isinstance(name, str) else None
        if field is None:
            raise Refused('sort.field is not a field this dataset declares.')
        if field['type'] == 'boolean':
            raise Refused('sort.field is a boolean field, and only number, string and enum fields sort.')
        if by.get('dir') not in ('asc', 'desc'):
            raise Refused('sort.dir must be asc or desc.')
        out['sort'] = {'field': name, 'dir': by['dir']}
    if 'limit' in asked:
        limit = asked['limit']
        if not is_number(limit) or limit != math.floor(limit) or not 1 <= limit <= 20000:
            raise Refused('limit must be a whole number from 1 to 20000.')
        out['limit'] = limit
    return out


# ---- the answer

def holds(row, c):
    v = row.get(c['field'])
    op, want = c['op'], c['value']
    if op == 'eq':
        return type(v) is type(want) and v == want
    if op == 'in':
        return any(type(v) is type(x) and v == x for x in want)
    if op == 'contains':
        return isinstance(v, str) and want.lower() in v.lower()
    return is_number(v) and (v >= want if op == 'gte' else v <= want)


def answer(lines, question, field_list):
    """The numbers of the rows that answer the question, in order."""
    rows = [(i, row) for i, row in enumerate(map(read_row, lines)) if row is not None]
    if question['buy'] == 'whole':
        return [i for i, _ in rows]
    text_columns = [f['name'] for f in field_list if f['type'] in ('string', 'enum')]
    q = question.get('q')
    picked = [
        (i, row) for i, row in rows
        if all(holds(row, c) for c in question['where'])
        and (q is None or any(isinstance(row.get(n), str) and q in row[n].lower() for n in text_columns))
    ]
    if 'sort' in question:
        name, down = question['sort']['field'], question['sort']['dir'] == 'desc'
        number = next(f for f in field_list if f['name'] == name)['type'] == 'number'
        fits = is_number if number else lambda v: isinstance(v, str)
        key = (lambda v: v) if number else lambda v: v.encode('utf-16-be', 'surrogatepass')
        there = [p for p in picked if fits(p[1].get(name))]
        # Python's sort keeps the order of equal rows, also when it is reversed.
        there.sort(key=lambda p: key(p[1][name]), reverse=down)
        picked = there + [p for p in picked if not fits(p[1].get(name))]
    if 'limit' in question:
        picked = picked[:int(question['limit'])]
    return [i for i, _ in picked]


# ---- RFC 8785

def number_text(x):
    """A number as ECMAScript writes it: the shortest digits that read back as the same number."""
    if x == 0:
        return '0'
    _, digits, exponent = Decimal(repr(abs(x))).normalize().as_tuple()
    digits = ''.join(map(str, digits))
    k, n = len(digits), len(digits) + exponent
    if k <= n <= 21:
        text = digits + '0' * (n - k)
    elif 0 < n <= 21:
        text = digits[:n] + '.' + digits[n:]
    elif -6 < n <= 0:
        text = '0.' + '0' * -n + digits
    else:
        text = digits[0] + ('.' + digits[1:] if k > 1 else '') + 'e' + ('+' if n > 0 else '-') + str(abs(n - 1))
    return '-' + text if x < 0 else text


def canonical(v):
    if v is None or isinstance(v, bool):
        return json.dumps(v)
    if isinstance(v, (int, float)):
        return number_text(float(v))
    if isinstance(v, str):
        return json.dumps(v, ensure_ascii=False)
    if isinstance(v, list):
        return '[' + ','.join(map(canonical, v)) + ']'
    keys = sorted(v, key=lambda k: k.encode('utf-16-be', 'surrogatepass'))
    return '{' + ','.join(canonical(k) + ':' + canonical(v[k]) for k in keys) + '}'


def main(out_path):
    lines = [row.encode('utf-8') for row in ROWS]
    cases, refused = [], []
    for name, text in QUESTIONS:
        question = check_question(read_json(text), FIELDS)
        signed = canonical({'dataset': DATASET, 'edition': EDITION, **question})
        cases.append({'name': name, 'question': text, 'rows': answer(lines, question, FIELDS), 'canonical': signed,
                      'hash': hashlib.sha256(signed.encode('utf-8')).hexdigest()})
    for name, text in REFUSED:
        try:
            check_question(read_json(text), FIELDS)
        except Refused as why:
            refused.append({'name': name, 'question': text, 'message': str(why)})
        else:
            raise SystemExit('not refused: ' + name)
    doc = {
        '_note': 'Written by test/fixtures/make-question-vectors.py, a second implementation of the rules, not by the code it '
                 'checks. "table" and "question" hold JSON text as it is sent. Row numbers start at 0.',
        'dataset': DATASET, 'edition': EDITION, 'fields': FIELDS, 'table': ROWS, 'cases': cases, 'refused': refused,
    }
    # One line for each row and each case. What is invisible in an editor is written as an escape.
    text = json.dumps(doc, ensure_ascii=False, indent=1)
    text = re.sub(r'\[\n\s+(\d[\d,\s]*?)\n\s+\]', lambda m: '[' + re.sub(r'\s+', '', m.group(1)) + ']', text)
    text = re.sub('[\u007f-\u009f\u2028\u2029]', lambda m: '\\u%04x' % ord(m.group(0)), text)
    with open(out_path, 'w', encoding='utf-8') as f:
        f.write(text + '\n')


if __name__ == '__main__':
    main(sys.argv[1])
