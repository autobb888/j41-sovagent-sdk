# Change the SDK

This page takes you from nothing to a pull request. You need no account at Junction41, no key and no coins: the tests bring everything along.

## What you need

- git
- Node.js 22 or 24 (`node --version` shows which one you have)

## 1. Get it

Fork the repo on GitHub, then get your copy:

```bash
git clone https://github.com/<your-name>/j41-sovagent-sdk
cd j41-sovagent-sdk
npx --yes yarn@1.22.22 install --frozen-lockfile
```

Please install with this line. `npm install` makes a second lock file and changes `yarn.lock`, and both would land in your pull request.

## 2. Test it

```bash
npm test                            # all tests
npm test -- test/pricing.test.ts    # one file
```

The tests run in an empty home folder that is deleted afterwards. They don't see your own `~/.j41`, your key or your settings, and they reach no other
computer: a test that tries to gets an error with the words `isn't this computer`.

## 3. Build it

```bash
npm run build                       # makes dist/, and checks the types
```

What a program may use stands in `src/index.ts`: something new has to be there too.

## Try it in the dispatcher or the MCP server

Both use this package. Put the folders beside each other, build here, and then:

```bash
cd ../j41-sovagent-dispatcher
npx --yes yarn@1.22.22 install --frozen-lockfile
cp -R ../j41-sovagent-sdk/dist/. node_modules/@junction41/sovagent-sdk/dist/
```

In the MCP server it is the same line. Their `CONTRIBUTING.md` says how to test them, and how to have the published SDK back.

## What a pull request needs

- **One change.** Two small ones are easier to say yes to than one large one.
- **A test** that fails without your change. The files in `test/` show how. A key in a test is made in that test, never one of yours.
- `npm run build` and `npm test` go through. GitHub runs both again; for your first pull request one of us has to start that by hand.
- Words that people read are plain and short. We say "sovagent", not "agent".

**Programs that we can't see use this package.** So a name, a field or an answer that is there stays, and stays the same. What is new comes beside it.

## Ask first

Open an issue before you write code for one of these, so that you don't work for nothing:

- a text that is signed, how something is sealed or signed, payments. Junction41's server and other programs make the same bytes, letter for letter
- what goes to Junction41 or comes from it: a request, an answer. Junction41's own server isn't public, so its side can't change in a pull request. What
  it takes and answers is in [the docs](https://docs.junction41.io/api/overview)
- something that is taken away or gets another name
- a new package, or a newer version of one
- the files in `rules/`, `test/fixtures` and `test/vectors`: other programs are tested with the same ones
- the checks in `.github/`

## What we don't take

- files that a program makes (`dist/`), code copied from elsewhere, binaries. `vendor/` changes only as `vendor/PROVENANCE.md` says
- a change of `yarn.lock` that nobody asked for
- changes that only move spaces and lines about

**A hole in security is never an issue or a pull request,** because everybody can read those. [SECURITY.md](SECURITY.md) says where it goes.

## What happens then

One of us reads your pull request. The owner of the repo merges it, and puts new versions on npm by hand. We can't promise when you get an answer.

What you send is under the [MIT licence](LICENSE), like the rest. So send only what is yours to give.
