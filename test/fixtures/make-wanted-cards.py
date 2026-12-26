"""Writes wanted-cards.json, the examples that the SDK, the server and the website hold their copy of src/sovdata/wanted.ts against.
The texts and hashes are made here a second time, by hand rules and not by the code: python3 test/fixtures/make-wanted-cards.py"""
import hashlib
import json
import pathlib

CARD = {"topic": "Second-hand prices of e-bikes", "country": "DE", "place": "Berlin", "placeFrom5": True,
        "columns": [{"name": "model", "type": "string"}, {"name": "price_eur", "type": "number"}, {"name": "has battery", "type": "boolean"}],
        "freshDays": 90, "maxPrice": "0.01", "rows": 1000}
without = lambda *names: {k: v for k, v in CARD.items() if k not in names}
withx = lambda **more: {**CARD, **more}


def text(card):
    return json.dumps(card, sort_keys=True, separators=(",", ":"), ensure_ascii=False)


def right(name, raw, **read):
    card = {**raw, **read}
    return {"name": name, "card": raw, "read": card, "hash": hashlib.sha256(text(card).encode()).hexdigest()}


RIGHT = [
    right("every field", CARD),
    right("no place, and any age will do", without("place", "placeFrom5", "freshDays"), place="", placeFrom5=False, freshDays=None),
    right("nulls and an empty place say the same", withx(place="", placeFrom5=False, freshDays=None)),
    right("the whole world", withx(country="world", place="", placeFrom5=False)),
    right("the longest of everything", {
        "topic": "ü" * 80, "country": "FR", "place": "é" * 60, "placeFrom5": False,
        "columns": [{"name": f"{i:02d}" + "x" * 62, "type": "number"} for i in range(20)], "freshDays": 3650, "maxPrice": "9999999999.9999", "rows": 20000}),
    right("the least of everything", {
        "topic": "x", "country": "IS", "place": "y", "placeFrom5": False, "columns": [{"name": "a", "type": "string"}], "freshDays": 1, "maxPrice": "0.0001", "rows": 1}),
    right("80 emojis are 80 characters", withx(topic="\U0001F6B2" * 80)),
]

UNSEEN = "a space at either end, two spaces or five combining marks in a row, or a character that can't be seen"
PRICE = "a decimal text of 0.0001 to 9999999999.9999, in steps of 0.0001, with no extra zeros"
wrong = lambda name, card, field, message: {"name": name, "card": card, "field": field, "message": message}
col = lambda *cols: withx(columns=[{"name": n, "type": t} for n, t in cols])
WRONG = [
    wrong("a list", [], None, "A card is an object."),
    wrong("nothing", None, None, "A card is an object."),
    wrong("a field nobody knows", withx(note="call me"), "note", "A card has no \"note\"."),
    wrong("no topic", without("topic"), "topic", "The topic has 1 to 80 characters."),
    wrong("an empty topic", withx(topic=""), "topic", "The topic has 1 to 80 characters."),
    wrong("81 characters", withx(topic="x" * 81), "topic", "The topic has 1 to 80 characters."),
    wrong("a topic of one space", withx(topic=" "), "topic", f"The topic must not have {UNSEEN}."),
    wrong("a line break", withx(topic="e-bikes\nand more"), "topic", f"The topic must not have {UNSEEN}."),
    wrong("a letter that can't be seen", withx(topic="e-\u200bbikes"), "topic", f"The topic must not have {UNSEEN}."),
    wrong("a mark that turns the direction", withx(topic="e-bikes \u202egnp"), "topic", f"The topic must not have {UNSEEN}."),
    wrong("no country", without("country"), "country", "The country is two capital letters, such as DE, or world."),
    wrong("a country in small letters", withx(country="de"), "country", "The country is two capital letters, such as DE, or world."),
    wrong("a country that isn't one", withx(country="XX"), "country", "The country is two capital letters, such as DE, or world."),
    wrong("a place that is too long", withx(place="x" * 61), "place", "The place has at most 60 characters."),
    wrong("a hidden character in the place", withx(place="Ber\u00adlin"), "place", f"The place must not have {UNSEEN}."),
    wrong("a place, and nothing says who sees it", without("placeFrom5"), "placeFrom5", "With a place, placeFrom5 says whether it stays hidden until 5 people ask who bought here before: true or false."),
    wrong("a hidden place that isn't there", withx(place=""), "placeFrom5", "placeFrom5 is for a card with a place."),
    wrong("no columns", withx(columns=[]), "columns", "A card has 1 to 20 columns."),
    wrong("21 columns", col(*[(f"c{i}", "string") for i in range(21)]), "columns", "A card has 1 to 20 columns."),
    wrong("a column without a type", withx(columns=[{"name": "model"}]), "columns", "Column 1: the type is string, number or boolean."),
    wrong("a type that a card doesn't have", col(("model", "string"), ("color", "enum")), "columns", "Column 2: the type is string, number or boolean."),
    wrong("a column with more to it", withx(columns=[{"name": "model", "type": "string", "values": ["a"]}]), "columns", "Column 1 has a name and a type, and nothing else."),
    wrong("a column name that is too long", col(("x" * 65, "string")), "columns", "Column 1: the name has 1 to 64 characters."),
    wrong("a column name with a hidden character", col(("mo\u2060del", "string")), "columns", f"Column 1: the name must not have {UNSEEN}."),
    wrong("a column twice", col(("price_eur", "number"), ("model", "string"), ("Price EUR", "string")), "columns", "Column 3 is there twice."),
    wrong("no days", withx(freshDays=0), "freshDays", "freshDays is a whole number from 1 to 3650, or left out."),
    wrong("too many days", withx(freshDays=3651), "freshDays", "freshDays is a whole number from 1 to 3650, or left out."),
    wrong("a price that is a number", withx(maxPrice=0.01), "maxPrice", f"maxPrice is {PRICE}."),
    wrong("a price of nothing", withx(maxPrice="0"), "maxPrice", f"maxPrice is {PRICE}."),
    wrong("no rows", withx(rows=0), "rows", "rows is a whole number from 1 to 20000."),
    wrong("too many rows", withx(rows=20001), "rows", "rows is a whole number from 1 to 20000."),
]

DATASET = {"kind": "rows", "rows": 5000, "fields": [{"name": "Model", "type": "string"}, {"name": "Price-EUR", "type": "number"}, {"name": "has_battery", "type": "boolean"}, {"name": "seller", "type": "string"}],
           "pricing": {"currency": "VRSCTEST", "amount": "0.01"}, "wholePrice": None, "edition": {"number": 3, "date": "2026-10-01"}}
dataset = lambda **more: {**DATASET, **more}
price = lambda amount, currency="VRSCTEST": {"currency": currency, "amount": amount}
fit = lambda name, card, data, day, **says: {"name": name, "card": card, "dataset": data, "day": day, "fit": says}
FULL = {**CARD}
FITS = [
    fit("everything, at the limit of everything", FULL, dataset(), "2026-12-30", columns=3, missing=[], price="fits", age="fits", date="2026-10-01", rows="fits", points=31),
    fit("a day too old", FULL, dataset(), "2026-12-31", columns=3, missing=[], price="fits", age="older", date="2026-10-01", rows="fits", points=29),
    fit("no edition: nobody knows how old it is", FULL, dataset(edition=None), "2026-12-30", columns=3, missing=[], price="fits", age="unknown", date=None, rows="fits", points=29),
    fit("a card that doesn't ask how old", withx(freshDays=None), dataset(), "2026-12-31", columns=3, missing=[], price="fits", age="fits", date="2026-10-01", rows="fits", points=31),
    fit("another type, and one that is missing", FULL, dataset(fields=[{"name": "model", "type": "number"}, {"name": "price eur", "type": "number"}]), "2026-12-30",
        columns=1, missing=["model", "has battery"], price="fits", age="fits", date="2026-10-01", rows="fits", points=15),
    fit("one of a few texts is a text", FULL, dataset(fields=[{"name": "model", "type": "enum", "values": ["a", "b"]}]), "2026-12-30",
        columns=1, missing=["price_eur", "has battery"], price="fits", age="fits", date="2026-10-01", rows="fits", points=15),
    fit("dearer", FULL, dataset(pricing=price("0.0101")), "2026-12-30", columns=3, missing=[], price="higher", age="fits", date="2026-10-01", rows="fits", points=27),
    fit("in another currency", FULL, dataset(pricing=price("0.001", "SOMECOIN")), "2026-12-30", columns=3, missing=[], price="other currency", age="fits", date="2026-10-01", rows="fits", points=27),
    fit("fewer rows than wanted", FULL, dataset(rows=999), "2026-12-30", columns=3, missing=[], price="fits", age="fits", date="2026-10-01", rows="fewer", points=30),
    fit("only as a whole, for what the wanted rows may cost", FULL, dataset(pricing=None, wholePrice=price("10")), "2026-12-30", columns=3, missing=[], price="fits", age="fits", date="2026-10-01", rows="fits", points=31),
    fit("only as a whole, and one step more", FULL, dataset(pricing=None, wholePrice=price("10.0001")), "2026-12-30", columns=3, missing=[], price="higher", age="fits", date="2026-10-01", rows="fits", points=27),
    fit("a small whole: only its own rows count", FULL, dataset(pricing=None, wholePrice=price("5.0001"), rows=500), "2026-12-30", columns=3, missing=[], price="higher", age="fits", date="2026-10-01", rows="fewer", points=26),
    fit("too dear by the row, and the whole fits", FULL, dataset(pricing=price("1"), wholePrice=price("9")), "2026-12-30", columns=3, missing=[], price="fits", age="fits", date="2026-10-01", rows="fits", points=31),
    fit("a listing without a catalog, for nothing", FULL, dataset(rows=0, fields=[], pricing=price("0"), edition=None), "2026-12-30",
        columns=0, missing=["model", "price_eur", "has battery"], price="unknown", age="unknown", date=None, rows="fewer", points=0),
]

out = pathlib.Path(__file__).with_name("wanted-cards.json")
out.write_text(json.dumps({"coin": ["VRSC", "VRSCTEST"], "right": RIGHT, "wrong": WRONG, "fits": FITS}, ensure_ascii=True, indent=1) + "\n")
