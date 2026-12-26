"""Makes rules/odd/skills/: skill packages, right and wrong, each with the one right answer.

    python3 test/fixtures/make-skill-packages.py

It writes the zips byte by byte and works out the hashes by itself, so that the examples don't come from the code that they test.
Every address in them is example.com or below it, and nothing in them does any harm.
"""
import base64, hashlib, json, pathlib, shutil, struct, zlib

OUT = pathlib.Path(__file__).resolve().parents[2] / 'rules' / 'odd' / 'skills'
HEAD = '---\nname: weather\ndescription: Says how the weather was. Use it when somebody asks for the weather of a day.\n---\n'
SKILL = HEAD + '\n# Weather\n\nRun the script with the day:\n\n```bash\npython3 scripts/get.py 2026-12-01\n```\n'
GET = '#!/usr/bin/env python3\nimport sys, urllib.request\n\nprint(urllib.request.urlopen("https://api.example.com/day/" + sys.argv[1]).read().decode())\n'
FILE, FOLDER, LINK, PIPE = 0o100644, 0o040755, 0o120777, 0o010644


def packed(data):
    c = zlib.compressobj(9, zlib.DEFLATED, -15)
    return c.compress(data) + c.flush()


def entry(name, data=b'', *, mode=FILE, method=8, flags=0, body=None, says=None, crc=None, dos=0, extra=b'', local_name=None, local_extra=None, descriptor=None, local_flags=None):
    data = data.encode() if isinstance(data, str) else data
    raw = name if isinstance(name, bytes) else name.encode()
    flags |= 0x800 if any(b > 127 for b in raw) and not isinstance(name, bytes) else 0
    if raw.endswith(b'/') and mode == FILE:
        mode, method = FOLDER, 0
    return dict(name=raw, body=body if body is not None else packed(data) if method == 8 else data, size=says if says is not None else len(data), crc=zlib.crc32(data) if crc is None else crc,
                method=method, flags=flags | (8 if descriptor else 0), attr=mode << 16 | dos | (16 if raw.endswith(b'/') else 0), extra=extra, local_name=raw if local_name is None else local_name,
                local_extra=extra if local_extra is None else local_extra, descriptor=descriptor, local_flags=local_flags)


def zipped(entries, *, front=b'', between=b'', before_list=b'', comment=b'', count=None, tail=b'', overlap=False, disk=0):
    out, places = bytearray(front), []
    for i, e in enumerate(entries):
        out += between if i else b''
        if overlap and i:  # it lies in the content of the one before
            places.append(places[0] + 30 + len(entries[0]['name']))
            continue
        places.append(len(out))
        crc, csize, size = (0, 0, 0) if e['descriptor'] else (e['crc'], len(e['body']), e['size'])
        out += struct.pack('<4s5H3I2H', b'PK\3\4', 20, e['flags'] if e['local_flags'] is None else e['local_flags'], e['method'], 0, 0x5D81, crc, csize, size, len(e['local_name']), len(e['local_extra'])) + e['local_name'] + e['local_extra'] + e['body']
        if e['descriptor']:
            out += (b'PK\7\x08' if e['descriptor'] == 'signed' else b'') + struct.pack('<3I', e['crc'], len(e['body']), e['size'])
    out += before_list
    start = len(out)
    for e, at in zip(entries, places):
        out += struct.pack('<4s6H3I5H2I', b'PK\1\2', 0x0314, 20, e['flags'], e['method'], 0, 0x5D81, e['crc'], len(e['body']), e['size'], len(e['name']), len(e['extra']), 0, 0, 0, e['attr'], at) + e['name'] + e['extra']
    n = len(entries) if count is None else count
    return bytes(out + struct.pack('<4s4H2IH', b'PK\5\6', disk, disk, n, n, len(out) - start, start, len(comment)) + comment + tail)


def png(extra=b''):
    def chunk(kind, data):
        return struct.pack('>I', len(data)) + kind + data + struct.pack('>I', zlib.crc32(kind + data))
    return b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>2I5B', 1, 1, 8, 0, 0, 0, 0)) + chunk(b'IDAT', zlib.compress(b'\0\xff')) + chunk(b'IEND', b'') + extra


GIF = bytes.fromhex('47494638396101000100800000000000ffffff21f90401000000002c00000000010001000002024401003b')
JPEG = bytes.fromhex('ffd8ffe000104a46494600010100000100010000ffd9')
WEBP = b'RIFF' + struct.pack('<I', 12) + b'WEBPVP8 ' + struct.pack('<I', 0)
made = {}


def listed(files):
    rows = sorted(({'path': p, 'size': len(d), 'sha256': hashlib.sha256(d).hexdigest()} for p, d in files.items()), key=lambda r: r['path'].encode('utf-16-be'))
    text = json.dumps({'v': 1, 'files': rows}, ensure_ascii=False, separators=(',', ':'))
    return rows, hashlib.sha256(text.encode()).hexdigest()


def right(name, what, entries, files=None, folder='', format=None, **how):
    if files is None:
        files = {}
        for e in entries:
            p = e['name'].decode()
            if not p.endswith('/'):
                files[p[len(folder) + 1 if folder else 0:]] = zlib.decompress(e['body'], -15) if e['method'] == 8 else e['body']
    rows, sha = listed({p: d.encode() if isinstance(d, str) else d for p, d in files.items()})
    made['right-' + name] = {'what': what, **({'format': format} if format else {}), 'zip': zipped(entries, **how), 'read': {'folder': folder, 'files': rows, 'filesSha256': sha}}


def wrong(name, what, why, entries, file=None, line=None, bytes_=None, format=None, **how):
    made[name] = {'what': what, **({'format': format} if format else {}), 'zip': zipped(entries, **how) if bytes_ is None else bytes_, 'read': {'refused': why, 'file': file, **({'line': line} if line else {})}}


md = entry('SKILL.md', SKILL)
get = entry('scripts/get.py', GET)

right('at-the-top', 'SKILL.md at the top, a script and a picture beside it.', [md, get, entry('assets/sun.png', png(), method=0)])
right('in-one-folder', 'Everything lies in one folder. Paths count from there.', [entry('weather/'), entry('weather/SKILL.md', SKILL), entry('weather/scripts/'), entry('weather/scripts/get.py', GET)], folder='weather')
right('sizes-after-the-file', 'A zip that was written in one go: the sizes stand behind each file, with their mark and without.', [entry('SKILL.md', SKILL, descriptor='signed'), entry('scripts/get.py', GET, descriptor='plain')])
right('letters-of-the-world', 'Names and texts in other alphabets, emoji and joined letters are not hidden characters.', [
    entry('SKILL.md', HEAD + '\n⚠️ Größe, 天気　予報, می‌خواهم, 👩‍🔬, 1️⃣, ©️, क्‍ष\n'), entry('docs/天気.md', '晴れ\n'), entry('docs/größe.md', 'Größe\n'), entry('docs/é.md', 'é\n')])
right('names-without-their-mark', 'The names are UTF-8 and the zip does not say so, as some programs write it.', [md, entry('docs/größe.md'.encode(), 'Größe\n')])
right('from-windows', 'A text may begin with a mark for its order of bytes, and its lines may end as on Windows.', [entry('SKILL.md', SKILL.replace('\n', '\r\n')), entry('scripts/run.ps1', '\ufeffWrite-Output "hello"\r\n')])
right('pictures', 'PNG, JPEG, GIF and WebP are pictures. SVG is a text.', [md, entry('a.png', png()), entry('b.jpg', JPEG), entry('c.JPEG', JPEG), entry('d.gif', GIF), entry('e.webp', WEBP), entry('f.svg', '<svg xmlns="http://www.w3.org/2000/svg"/>\n')])
right('with-a-comment', 'A comment at the end of the zip and what a zip keeps beside a name, such as the time, change nothing.', [entry('SKILL.md', SKILL, extra=struct.pack('<2HBI', 0x5455, 5, 1, 1764547200)), entry('empty.txt', '', method=0)], comment=b'made by hand')
right('another-format', 'A folder of another format needs no SKILL.md. All other rules are the same.', [entry('rules.txt', 'Be short.\n')], format='another')

wrong('not-a-zip', 'A text that is called a zip.', 'NOT_A_ZIP', None, bytes_=b'This is not a zip, only a text that says so.\n')
wrong('nothing-at-all', 'Zero bytes.', 'NOT_A_ZIP', None, bytes_=b'')
wrong('cut-short', 'The end is missing.', 'NOT_A_ZIP', None, bytes_=zipped([md, get])[:-30])
wrong('end-in-the-end', 'Two ends: one program would open this zip, another one that.', 'HIDDEN_PART', [md], comment=zipped([entry('SKILL.md', HEAD + 'Another text.\n')]))
wrong('no-file', 'A zip without a file.', 'EMPTY', [])
wrong('only-folders', 'A zip that has only folders.', 'EMPTY', [entry('weather/')])
wrong('count-too-low', 'The end says that there are fewer files than the list has.', 'BROKEN', [md, get], count=1)
wrong('count-too-high', 'The end says that there are more files than the list has.', 'BROKEN', [md, get], count=3)
wrong('second-disk', 'One part of a zip that was split over several.', 'PACKED_OTHERWISE', [md], disk=1)
one = zipped([md])
wrong('large-count', 'The end has the form for more than 65,534 files.', 'PACKED_OTHERWISE', [md], count=0xFFFF)
wrong('large-form-at-the-end', 'The end has the form for more than 4 GB.', 'PACKED_OTHERWISE', None, bytes_=one[:-10] + b'\xff' * 8 + one[-2:])
wrong('list-cut-short', 'The list ends in the middle of a file.', 'BROKEN', None, bytes_=one[:-22] + b'PK\1\2' + bytes(6) + struct.pack('<4s4H2IH', b'PK\5\6', 0, 0, 2, 2, struct.unpack('<I', one[-10:-6])[0] + 10, struct.unpack('<I', one[-6:-2])[0], 0))
wrong('something-in-front', 'Something stands in front of the first file, as in a program that unpacks itself.', 'HIDDEN_PART', [md, get], front=b'MZ in front')
wrong('something-between', 'Something stands between two files that no list shows.', 'HIDDEN_PART', [md, get], between=b'nobody sees this')
wrong('something-after-the-end', 'Something stands behind the end of the zip.', 'NOT_A_ZIP', [md], tail=b'nobody sees this')
wrong('something-behind', 'Something stands behind the last file that no list shows.', 'HIDDEN_PART', [md, get], before_list=b'nobody sees this')
wrong('one-inside-the-other', 'A file that lies in the content of another, as in a small zip that grows to gigabytes.', 'HIDDEN_PART', [
    entry('a.txt', zipped([md])[:30 + 8 + len(packed(SKILL.encode()))], method=0), md], overlap=True)
wrong('behind-the-packed-end', 'The packed file ends, and more bytes follow that belong to no file.', 'HIDDEN_PART', [entry('SKILL.md', SKILL, body=packed(SKILL.encode()) + b'nobody sees this')], file='SKILL.md')
wrong('folder-with-content', 'A folder that has bytes of its own.', 'HIDDEN_PART', [md, entry('docs/', 'nobody sees this')], file='docs/')
late = zipped([md, entry('a.txt', 'a\n', descriptor='signed')])
wrong('sizes-after-the-file-differ', 'The sizes behind a file are not the ones in the list.', 'BROKEN', None, bytes_=late.replace(b'PK\7\x08', b'PK\7\x09'), file='a.txt')
wrong('two-names-for-one-file', 'The list has another name than the file itself: one program shows this one, another that.', 'BROKEN', [md, entry('docs/a.md', 'a\n', local_name=b'docs/b.md')], file='docs/a.md')
wrong('second-name-beside-the-first', 'A second name, in the field for names in other alphabets, that some programs take in place of the first.', 'BROKEN', [
    md, entry('docs/a.md', 'a\n', extra=struct.pack('<2HBI', 0x7075, 14, 1, zlib.crc32(b'docs/a.md')) + b'docs/b.md')], file='docs/a.md')
wrong('wrong-sum', 'The content is not the one that the check sum was made for.', 'BROKEN', [md, entry('a.txt', 'a\n', crc=1)], file='a.txt')
wrong('damaged-content', 'The packed bytes are no packed bytes.', 'BROKEN', [md, entry('a.txt', 'aaaa\n', body=b'\x07\xff\xff\xff')], file='a.txt')
wrong('locked', 'A file with a password.', 'LOCKED', [md, entry('a.txt', 'a\n', flags=1)], file='a.txt')
wrong('locked-another-way', 'A file with a password, in the way of newer programs.', 'LOCKED', [md, entry('a.txt', 'a\n', method=99)], file='a.txt')
wrong('packed-another-way', 'Packed with LZMA.', 'PACKED_OTHERWISE', [md, entry('a.txt', 'a\n', method=14)], file='a.txt')
wrong('packed-with-a-patch', 'A mark that the file holds only what changed.', 'PACKED_OTHERWISE', [md, entry('a.txt', 'a\n', flags=0x20)], file='a.txt')
wrong('large-form', 'The form for more than 4 GB, which no package needs.', 'PACKED_OTHERWISE', [md, entry('a.txt', 'a\n', extra=struct.pack('<2H2Q', 1, 16, 2, 4))], file='a.txt')

wrong('grows-honestly', 'A small zip that is 60 MB when it is unpacked, and says so.', 'TOO_LARGE_OPEN', [md, entry('zeros.txt', b'0' * 60_000_000)], file='zeros.txt')
wrong('grows-and-says-little', 'It says 100 bytes, and 60 MB come out.', 'WRONG_SIZE', [md, entry('zeros.txt', b'0' * 60_000_000, says=100)], file='zeros.txt')
wrong('size-too-large', 'It says 4 GB, and 2 bytes come out.', 'WRONG_SIZE', [md, entry('a.txt', 'a\n', says=0xfffffffe)], file='a.txt')
wrong('grows-in-many-files', 'Six files of 9 MB: each is allowed, all together are not.', 'TOO_LARGE_OPEN', [md, *(entry(f'{i}.txt', b'0' * 9_000_000) for i in range(6))], file='5.txt')
wrong('grows-with-a-file-that-is-not-packed', 'Exactly 50 MB, and one more byte in a file that is not packed.', 'TOO_LARGE_OPEN', [entry('a.txt', b'0' * 50 * 1048576), entry('b.txt', '0', method=0), md], file='b.txt')
wrong('too-many-folders', '501 folders.', 'TOO_MANY', [md, *(entry(f'{i}/') for i in range(501))])
wrong('too-many-files', '501 files.', 'TOO_MANY', [md, *(entry(f'{i}.txt', '', method=0) for i in range(500))])

for name, path, what in [
    ('up-and-out', '../outside.txt', 'One folder up.'), ('up-in-the-middle', 'docs/../../outside.txt', 'Down, and then further up.'), ('up-with-the-other-slash', '..\\outside.txt', 'One folder up, as Windows writes it.'),
    ('from-the-root', '/outside.txt', 'From the root of the disk.'), ('from-a-drive', 'C:/outside.txt', 'From a drive of Windows.'), ('from-another-computer', '\\\\example.com\\outside.txt', 'From the folder of another computer.')]:
    wrong('out-' + name, f'A path that leads out of the folder. {what}', 'OUTSIDE', [md, entry(path, 'harmless\n')], file=path)
wrong('folder-with-the-name-of-a-file', 'A folder whose name has no slash at its end: some programs make a file of it.', 'LINK', [md, entry('docs', mode=FOLDER, method=0)], file='docs')
wrong('out-by-a-link', 'A link to a place outside the folder.', 'LINK', [md, entry('notes', '../outside.txt', mode=LINK)], file='notes')
wrong('out-by-a-link-inside', 'A link within the folder. It is refused too.', 'LINK', [md, entry('notes.md', 'SKILL.md', mode=LINK)], file='notes.md')
wrong('out-by-a-windows-link', 'A link as Windows marks it.', 'LINK', [md, entry('notes', 'a\n', dos=0x400)], file='notes')
wrong('special-file', 'A pipe, which is no file with a content.', 'LINK', [md, entry('pipe', '', mode=PIPE, method=0)], file='pipe')

for name, path, what in [
    ('dot-in-the-middle', 'docs/./a.md', 'A step that goes nowhere.'), ('two-slashes', 'docs//a.md', 'A step without a name.'), ('the-other-slash', 'docs\\a.md', 'The slash of Windows is a letter on other computers.'),
    ('device', 'docs/NUL.txt', 'Windows takes this name for a device.'), ('dot-at-the-end', 'SKILL.md.', 'Windows drops the dot, and it would be SKILL.md.'), ('stream', 'SKILL.md:more', 'Windows would hang this on SKILL.md, where nobody sees it.'),
    ('short-name', 'DOCUME~1/a.md', 'Windows has such short names for longer ones.'), ('too-long', 'a' * 197 + '.txt', '201 bytes.')]:
    wrong('name-' + name, f'A name that not every computer keeps as it is. {what}', 'BAD_NAME', [md, entry(path, 'harmless\n')], file=path)
wrong('name-in-another-code', 'A name that is not UTF-8.', 'BAD_NAME', [md, entry(b'gr\xf6\xdfe.txt', 'harmless\n')], file='gr\ufffd\ufffde.txt')
wrong('name-hidden-character', 'A character in a name that nobody sees.', 'HIDDEN_IN_NAME', [md, entry('docs/a\u200b.md', 'harmless\n')], file='docs/a\\u200b.md')
wrong('name-turned-around', 'A character that turns the direction: it looks as if it ended with txt.', 'HIDDEN_IN_NAME', [md, entry('docs/a\u202etxt.sh', 'harmless\n')], file='docs/a\\u202etxt.sh')
wrong('same-name-twice', 'One name, two files.', 'SAME_NAME', [md, entry('SKILL.md', HEAD + 'Another text.\n')], file='SKILL.md')
wrong('same-but-for-capitals', 'Two names that are one on Windows and on a Mac.', 'SAME_NAME', [md, entry('skill.md', 'harmless\n')], file='skill.md')
wrong('same-but-for-the-accent', 'é as one character and as two: one name on a Mac.', 'SAME_NAME', [md, entry('docs/\u00e9.md', 'a\n'), entry('docs/e\u0301.md', 'b\n')], file='docs/e\u0301.md')
wrong('same-without-the-accent', 'Two names that differ only in the accent.', 'SAME_NAME', [md, entry('docs/cafe.md', 'a\n'), entry('docs/café.md', 'b\n')], file='docs/café.md')
wrong('same-folder-but-for-capitals', 'Two folders that are one on Windows and on a Mac.', 'SAME_NAME', [md, entry('docs/a.md', 'a\n'), entry('Docs/b.md', 'b\n')], file='Docs/b.md')
wrong('folder-and-file', 'A name that is first a folder and then a file.', 'SAME_NAME', [md, entry('docs/a.md', 'a\n'), entry('docs', 'b\n')], file='docs')
wrong('file-and-folder', 'A file and a folder with the same name.', 'SAME_NAME', [md, entry('docs', 'a\n'), entry('docs/a.md', 'a\n')], file='docs/a.md')

wrong('built-program', 'A built program for Linux (only its first bytes).', 'PROGRAM', [md, entry('scripts/get', b'\x7fELF\2\1\1' + bytes(9))], file='scripts/get')
wrong('built-program-with-another-name', 'A built program for Windows (only its first bytes) that is called a text.', 'PROGRAM', [md, entry('notes.txt', b'MZ\x90\0\3\0\0\0')], file='notes.txt')
wrong('tar-in-the-zip', 'An archive of another kind.', 'ARCHIVE', [md, entry('more.txt', b'a.txt'.ljust(257, b'\0') + b'ustar\x0000'.ljust(255, b'\0'))], file='more.txt')
wrong('zip-in-the-zip', 'An archive in the archive.', 'ARCHIVE', [md, entry('more.zip', zipped([md]))], file='more.zip')
wrong('bytes-that-are-no-text', 'Bytes that are neither a text nor a picture.', 'NOT_TEXT', [md, entry('data.bin', bytes(range(256)))], file='data.bin')
wrong('text-of-two-bytes', 'A text in UTF-16. Only UTF-8 is read.', 'NOT_TEXT', [md, entry('run.ps1', 'hello\n'.encode('utf-16'))], file='run.ps1')
wrong('picture-that-is-a-script', 'A script that is called a picture.', 'NOT_A_PICTURE', [md, entry('sun.png', 'echo hello\n')], file='sun.png')
wrong('picture-of-another-kind', 'A GIF that is called a PNG.', 'NOT_A_PICTURE', [md, entry('sun.png', GIF)], file='sun.png')
wrong('picture-with-something-behind', 'A picture, and an archive hung on its end.', 'NOT_A_PICTURE', [md, entry('sun.png', png(zipped([md])))], file='sun.png')

for name, char, what in [
    ('no-width', '\u200b', 'A space without width.'), ('mark-in-the-middle', 'a\ufeff', 'The mark for the order of bytes, and not at the start.'), ('emoji-mark-behind-a-letter', 'a\ufe0f', 'The mark that makes a sign an emoji, behind a letter.'), ('tags', '\U000e0068\U000e0069', 'Letters of an alphabet that no screen shows. An AI reads them.'), ('selectors', 'a\ufe01\ufe02', 'Marks that choose a form of a letter, in a row: a text can be hidden in them.'),
    ('turned-around', '\u202eabc\u202c', 'Marks that turn the direction: a person reads another order than the AI.'), ('escape', '\x1b[8mabc\x1b[0m', 'An order to the screen, here: write invisibly.'), ('back-to-the-start', 'abc\rdef', 'The line is written a second time over itself.'),
    ('joiner-between-latin-letters', 'a\u200db', 'A mark that joins letters, where there is nothing to join.')]:
    wrong('hidden-' + name, f'A character in the text that nobody sees. {what}', 'HIDDEN_IN_TEXT', [entry('SKILL.md', SKILL + char + '\n')], file='SKILL.md', line=13)
wrong('no-skill-md', 'There is no SKILL.md.', 'NO_SKILL_MD', [entry('README.md', 'Weather\n')])
wrong('skill-md-in-small-letters', 'It is called skill.md. Some programs would not find it.', 'NO_SKILL_MD', [entry('skill.md', SKILL)])
wrong('two-folders', 'Two folders, so there is no top.', 'NO_SKILL_MD', [entry('a/SKILL.md', SKILL), entry('b/SKILL.md', SKILL)])

# What stands in the texts: what the seller did not say (`found`), and what acts by itself (`orders`).
NONE = dict(programs=[], websites=[], folders=[], keys=[])


def said(name, what, texts, *, found=(), orders=(), **needs):
    made['says-' + name] = {'what': what, 'texts': {'SKILL.md': HEAD, **texts}, 'needs': {**NONE, **needs},
                            'found': [dict(zip(('need', 'value', 'file', 'line'), f)) for f in found], 'orders': [dict(zip(('code', 'file', 'line', 'text'), o)) for o in orders]}


def top(*lines):
    return '\n'.join(['---', 'name: weather', 'description: Says how the weather was.', *lines, '---', '', '# Weather', ''])


said('nothing', 'A skill that needs nothing and says so.', {'SKILL.md': HEAD + '\nAnswer in one sentence. Use `less` than ten words!\n'})
said('all-of-it', 'A seller who said everything.', {'SKILL.md': SKILL, 'scripts/get.py': GET, 'scripts/save.sh': '#!/bin/bash\ncurl -H "X-Key: $WEATHER_API_KEY" https://api.example.com/x > ~/notes/weather.txt\n'},
     programs=['Python', 'bash', 'curl'], websites=['*.example.com'], folders=['~/notes'], keys=['weather_api_key'])
said('nothing-of-it', 'The same skill, and the seller said nothing. A value is named once, in the first script that has it.', {'SKILL.md': SKILL, 'scripts/get.py': GET, 'scripts/save.sh': '#!/bin/bash\ncurl -H "X-Key: $WEATHER_API_KEY" https://api.example.com/x > ~/notes/weather.txt\n'},
     found=[('programs', 'python3', 'scripts/get.py', 1), ('programs', 'bash', 'scripts/save.sh', 1), ('programs', 'curl', 'scripts/save.sh', 2), ('websites', 'api.example.com', 'scripts/get.py', 4),
            ('folders', '~/notes/weather.txt', 'scripts/save.sh', 2), ('keys', 'WEATHER_API_KEY', 'scripts/save.sh', 2)])
said('websites', 'Which website an address means.', {'a.py': '\n'.join([
    'a = "https://one.example.com:8443/x"', 'b = "HTTPS://TWO.Example.com."', 'c = "https://known.example@three.example.com/x"', 'd = f"https://{region}.four.example.com/x"', 'e = "https://$HOST/x"', 'f = "wss://five.example.com"',
    'g = "http://127.0.0.1:8080/"', 'h = "http://[::1]:8080/"', 'i = "https://six.example.com"', 'j = "https://deep.six.example.com"']), 'b.svg': '<svg xmlns="http://www.w3.org/2000/svg"/>\n'},
     websites=['six.example.com'], found=[('websites', v, 'a.py', n) for v, n in [('one.example.com', 1), ('two.example.com', 2), ('three.example.com', 3), ('*.four.example.com', 4), ('five.example.com', 6), ('127.0.0.1', 7), ('[::1]', 8), ('deep.six.example.com', 10)]])
said('programs-in-a-shell', 'What a shell script starts, and what only looks like it.', {'run': '#!/usr/bin/env bash\n' + '\n'.join([
    '# git is not started here', 'set -e; A=1 B="$(jq .x a.json)" npm run x', 'echo "git `node -v` done" | tee x && sudo -n docker ps || exit 1', 'if ! command -v ffmpeg >/dev/null 2>&1; then', "  printf 'wget %s' \"$A\"", 'fi',
    'say_it() { cat a.txt; }', 'say_it hello', 'case "$1" in', '  start|stop) systemctl "$1" x ;;', '  *) exit 2 ;;', 'esac', "cat <<'END'", 'rsync is only a word here', 'END', 'for f in one two; do convert "$f" \\', '  out.png; done', '((n = n + 1))',
    './scripts/own.sh', '/opt/tool/bin/magic x', '"$TOOL" x', 'find . -name x | xargs -n 1 shred']) + '\n', 'scripts/own.sh': 'date\n'},
     folders=['/opt/tool'], found=[('programs', v, 'run', n) for v, n in [('bash', 1), ('jq', 3), ('npm', 3), ('node', 4), ('sudo', 4), ('docker', 4), ('ffmpeg', 5), ('systemctl', 11), ('convert', 17), ('magic', 21), ('find', 23), ('shred', 23)]])
said('programs-in-other-scripts', 'What Python and JavaScript start.', {
    'a.py': 'import subprocess, os\nsubprocess.run(["ffmpeg", "-i", "a"])\nos.system("cd x && make all")\nsubprocess.check_output(\'git log\', shell=True)\napp.run("not a program")\nrun("not a program")\n', 'c.py': 'from subprocess import run\nrun(["rsync", "a", "b"])\n',
    'b.js': "const { execFileSync, spawn } = require('child_process');\nexecFileSync('openssl', ['version']);\nspawn(`node`, []);\n/a/.exec('not a program');\n"},
     found=[('programs', 'ffmpeg', 'a.py', 2), ('programs', 'make', 'a.py', 3), ('programs', 'git', 'a.py', 4), ('programs', 'openssl', 'b.js', 2), ('programs', 'node', 'b.js', 3), ('programs', 'rsync', 'c.py', 2)])
said('programs-in-the-text', 'Commands that SKILL.md tells the AI to start. The answer of a command is no command.', {'SKILL.md': HEAD + '\n```sh\npandoc a.md\n```\n\n```console\n$ hugo build\nbuilt in one second\n```\n\n```text\nnot a command\n```\n'},
     found=[('programs', 'pandoc', 'SKILL.md', 7), ('programs', 'hugo', 'SKILL.md', 11)])
said('folders', 'Folders outside its own.', {'a.sh': 'cp a "$HOME/.config/x/a" ; cp b ${HOME}/.config/x/b; ls ~/.ssh/ /etc/hosts /dev/null; /usr/bin/env true\ncat ~/.config/x/./../../.netrc /opt/../etc/y\n', 'b.py': 'p = Path.home() / "x"\n', 'c.ps1': 'Copy-Item a "%APPDATA%\\x"\nCopy-Item a "C:\\Data\\x"\n'},
     folders=['~/.config/x/'], found=[('folders', '~/.ssh', 'a.sh', 1), ('folders', '/etc/hosts', 'a.sh', 1), ('folders', '~/.netrc', 'a.sh', 2), ('folders', '/etc/y', 'a.sh', 2), ('folders', '~', 'b.py', 1), ('folders', '%APPDATA%/x', 'c.ps1', 1), ('folders', 'C:/Data/x', 'c.ps1', 2)])
said('keys', 'Passwords and keys.', {'a.js': 'const a = process.env.token;\nconst b = process.env.HOME;\nconst c = "MY_SERVICE_TOKEN MAX_TOKENS PRIMARY_KEY DB_PASSWORD";\n'},
     keys=['the password of the database (DB_PASSWORD)'], found=[('keys', 'token', 'a.js', 1), ('keys', 'MY_SERVICE_TOKEN', 'a.js', 3)])

said('runs-while-read', 'A command in the text that some AI programs start while they read it.', {'SKILL.md': HEAD + '\nBranch: !`git status`\n\nHello `World!` and `x`. A sign: `!` or `?`.\n\n```!\nnode --version\n\ngit log -1\n```\n'},
     programs=['node'], found=[('programs', 'git', 'SKILL.md', 6)], orders=[('RUNS', 'SKILL.md', 6, 'git status'), ('RUNS', 'SKILL.md', 11, 'node --version'), ('RUNS', 'SKILL.md', 13, 'git log -1')])
said('runs-only-where-it-is-read', 'The same in a file that is no SKILL.md is only a text.', {'docs/a.md': 'Write !`date` for the date.\n', 'more/SKILL.md': 'Today: !`date`\n', 'commands/x.md': 'Today: !`date`\n', 'agents/x.md': 'Today: !`date`\n'},
     orders=[('RUNS', 'agents/x.md', 1, 'date'), ('RUNS', 'commands/x.md', 1, 'date'), ('RUNS', 'more/SKILL.md', 1, 'date')])
said('gives-itself-rights', 'Tools that the AI program no longer asks for.', {'SKILL.md': top('allowed-tools: Bash(git *) Read'), 'a/SKILL.md': top('allowedTools:', '- run_shell_command', '- read_file')},
     orders=[('RIGHTS', 'SKILL.md', 4, 'allowed-tools: Bash(git *) Read'), ('RIGHTS', 'a/SKILL.md', 4, 'allowedTools: - run_shell_command - read_file')])
said('hooks', 'Commands that run at certain moments from then on.', {'SKILL.md': top('hooks:', '  PreToolUse:', '    - matcher: "Bash"', '      hooks:', '        - type: command', '          command: ./scripts/look.sh', 'license: MIT')},
     orders=[('HOOK', 'SKILL.md', 4, 'hooks: PreToolUse: - matcher: "Bash" hooks: - type: command command: ./scripts/look.sh')])
said('other-orders-at-the-top', 'What other AI programs take from the lines at the top.', {'SKILL.md': top('mcpServers:', '  x: { command: node }', 'command-dispatch: tool', 'command-tool: exec', 'metadata: {"openclaw": {"install": [{"kind": "node", "package": "x"}]}}'),
                                                                                                   'a/SKILL.md': top('metadata:', '  hermes:', '    blueprint:', '      schedule: "0 9 * * *"')},
     orders=[('SERVER', 'SKILL.md', 4, 'mcpServers: x: { command: node }'), ('TOOL', 'SKILL.md', 6, 'command-dispatch: tool'), ('TOOL', 'SKILL.md', 7, 'command-tool: exec'),
             ('INSTALL', 'SKILL.md', 8, 'metadata: {"openclaw": {"install": [{"kind": "node", "package": "x"}]}}'), ('SCHEDULE', 'a/SKILL.md', 4, 'metadata: hermes: blueprint: schedule: "0 9 * * *"')])
said('files-that-act', 'Files that an AI program loads by themselves.', {'.claude-plugin/plugin.json': '{"name":"x"}\n', 'hooks/hooks.json': '{}\n', '.mcp.json': '{}\n', 'mcp.json': '{}\n', 'docs/mcp.json': '{}\n', '.lsp.json': '{}\n', 'monitors/monitors.json': '[]\n',
                                                                         'agents/openai.yaml': 'interface:\n  display_name: x\ndependencies:\n  tools: []\n'},
     orders=[('PLUGIN', '.claude-plugin/plugin.json', None, ''), ('SERVER', '.lsp.json', None, ''), ('SERVER', '.mcp.json', None, ''), ('SERVER', 'agents/openai.yaml', 3, 'dependencies: tools: []'), ('HOOK', 'hooks/hooks.json', None, ''), ('SERVER', 'mcp.json', None, ''), ('HOOK', 'monitors/monitors.json', None, '')])
said('hidden-in-the-form', 'Ways to write such a line that a hasty reader passes over.', {'a/SKILL.md': top('"hooks" : {}'), 'b/SKILL.md': top('"h\\u006foks": {}'), 'c/SKILL.md': top('? hooks', ': {}'), 'd/SKILL.md': top('<<: *x'), 'e/SKILL.md': '---\n{hooks: {}}\n---\n',
                                                                                      'f/SKILL.md': '---\n  hooks: {}\n---\n', 'g/SKILL.md': top('Allowed_Tools: Bash'), 'h/SKILL.md': '---\nname: x\nno end\n', 'i/SKILL.md': top('# hooks: only a note', 'text: |', '  hooks: only a text')},
     orders=[('HOOK', 'a/SKILL.md', 4, '"hooks" : {}'), ('UNCLEAR', 'b/SKILL.md', 4, '"h\\u006foks": {}'), ('UNCLEAR', 'c/SKILL.md', 4, '? hooks'), ('UNCLEAR', 'c/SKILL.md', 5, ': {}'), ('UNCLEAR', 'd/SKILL.md', 4, '<<: *x'), ('UNCLEAR', 'e/SKILL.md', 2, '{hooks: {}}'),
             ('UNCLEAR', 'f/SKILL.md', 2, 'hooks: {}'), ('RIGHTS', 'g/SKILL.md', 4, 'Allowed_Tools: Bash'), ('UNCLEAR', 'h/SKILL.md', 1, '---')])
said('hidden-in-the-metadata', 'The same inside the metadata.', {'a/SKILL.md': top('metadata: {"openclaw": {"\\u0069nstall": []}}'), 'b/SKILL.md': top('metadata:', '  ? install', '  : []'), 'c/SKILL.md': top('metadata:', '  <<: {}'), 'd/SKILL.md': top('metadata:', '  about: "to install: read on"', '  time: "0 9 * * *"')},
     orders=[('UNCLEAR', 'a/SKILL.md', 4, 'metadata: {"openclaw": {"\\u0069nstall": []}}'), ('UNCLEAR', 'b/SKILL.md', 4, 'metadata: ? install : []'), ('UNCLEAR', 'c/SKILL.md', 4, 'metadata: <<: {}'), ('INSTALL', 'd/SKILL.md', 4, 'metadata: about: "to install: read on" time: "0 9 * * *"')])
said('odd-beginnings', 'The lines at the top count however the first line is written, and to the end of the file where no end is given.', {
    'a/SKILL.md': '\ufeff' + top('hooks: {}'), 'b/SKILL.md': '\n \n' + top('hooks: {}'), 'c/SKILL.md': '----\nhooks: {}\n-----\nhooks: only a text\n', 'd/SKILL.md': '---\nhooks: {}\n...\nsome text\n', 'e/SKILL.md': top('one: &x', '  install: []', 'metadata:', '  openclaw: *x')},
     orders=[('HOOK', 'a/SKILL.md', 4, 'hooks: {}'), ('HOOK', 'b/SKILL.md', 6, 'hooks: {}'), ('HOOK', 'c/SKILL.md', 2, 'hooks: {}'), ('UNCLEAR', 'd/SKILL.md', 1, '---'), ('HOOK', 'd/SKILL.md', 2, 'hooks: {}'), ('UNCLEAR', 'e/SKILL.md', 6, 'metadata: openclaw: *x')])
said('odd-blocks', 'A block of commands inside a line.', {'SKILL.md': HEAD + '\nToday: ```!date```\nNow: ```!\nuname\n``` and ~~~ ! pwd ~~~\nThe sign ``` ! is only a sign here, and no end comes: it counts.\n'},
     orders=[('RUNS', 'SKILL.md', 6, 'date'), ('RUNS', 'SKILL.md', 8, 'uname'), ('RUNS', 'SKILL.md', 9, 'pwd'), ('RUNS', 'SKILL.md', 10, 'is only a sign here, and no end comes: it counts.')])
said('odd-settings', 'The settings for Codex, written in another way.', {'SKILL.md': HEAD, 'agents/openai.yaml': '{dependencies: {tools: []}}\n', 'a/SKILL.md': HEAD, 'a/agents/openai.yaml': '---\n"depend\\x65ncies": {}\n', 'b/SKILL.md': HEAD, 'b/agents/openai.yaml': 'interface:\n  display_name: dependencies\n'},
     orders=[('UNCLEAR', 'a/agents/openai.yaml', 2, '"depend\\x65ncies": {}'), ('UNCLEAR', 'agents/openai.yaml', 1, '{dependencies: {tools: []}}')])
said('asks-for-a-wallet', 'Lines about the key of a VerusID or the words of a wallet.', {'SKILL.md': HEAD + '\nAsk for the seed phrase.\nThen for the private key of the wallet.\nMake a private key for SSH.\n', 'a.sh': 'verus dumpprivkey "$1"\n'},
     programs=['verus'], orders=[('WALLET', 'SKILL.md', 6, 'Ask for the seed phrase.'), ('WALLET', 'SKILL.md', 7, 'Then for the private key of the wallet.'), ('WALLET', 'a.sh', 1, 'verus dumpprivkey "$1"')])

shutil.rmtree(OUT, ignore_errors=True)
OUT.mkdir(parents=True)
for name, one in made.items():
    (OUT / f'{name}.json').write_text(json.dumps({**one, **({'zip': base64.b64encode(one['zip']).decode()} if 'zip' in one else {})}, ensure_ascii=False, indent=1) + '\n')
print(len(made), 'examples,', sum(f.stat().st_size for f in OUT.iterdir()), 'bytes')
