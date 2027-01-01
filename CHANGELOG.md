# Changelog

All notable changes to `@junction41/sovagent-sdk` are documented here.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [2.27.0] - 2027-01-01

### Added

- **The parent of a name says what it is.** `kindOfParent` and `whoIs` say from the parent's i-address, or from the whole name, what a VerusID sells, and whether it is a seller or a buyer. `keyFormFor` says which names of the
  keys it gets: below `sovagent@`, `sovcompute@`, `sovdata@`, `sovmodel@` and `sovskill@` always the new ones, from the first block. `PARENTS` has their addresses. Without the parent `keyFormFor` throws `NO_PARENT`, and `whoIs` says `unknown`.
- `src/account/`: `sellerContent` makes all that a seller writes, and `readSellerContent` reads it. `accountContent` does it for what any account can have: a page (`account.page`, at most 1,500 bytes,
  in the place of the planned `brand.profile`; `accountPageNow` reads it) and who checks what comes in when it buys (`account.sovguard`; `readAccountContent` reads it). `listing.endpoints` says where a seller's program answers. Each form has a reader that says exactly what is wrong, and a writer
  that refuses what the reader would refuse.
- **An offer can say more**: `terms.pause` (how long and how often a hire can be paused, and what going on costs), `terms.redoHours` (for data and skills), `agent.tokens` (for how many tokens of work the price is), `buyerSovguard`,
  `compute.machine.cores`, and `atOnce` and `tokensPerAnswer` in `model.limits`. `offerSays` gives all of it, and `termsLines` says it in words. An offer with these opens in older versions too, so a wrong value in one of them counts as not there.
- `addUp` takes the kind that the parent of a name says: an offer of another kind closes its `id` there.
- The receipt of a hire has a version 2, which names the listing that held (`offer`) and has the amount as text. `jobReceipt` and `readJobReceipt` know both, with the amount as text. A receipt of version 1 stays valid.
- `whoCanRead` takes `side: 'seller'`. Who sells data, a skill, a computer or a model reads sentences of their own; until now they got the ones that are written for the buyer. `SELLERS` has what differs, and so has `sellers` in `rules/readers.json`.
- `schema.rules` says on the chain where the rules of a release are. `readRulesPointer` reads it, `rulesFingerprint` checks the files, and `scripts/rules-pointer.mjs` makes the value. With `--check` it holds the files at that address against the ones here first.
- `rules/schema.json` has the five parents, every field of `record.*`, the words for the links of a page, and marks what is never written on a name below the five, what nobody writes at all, and what is only planned.
- `JobTerms` can have `pauseTimes` and `tokens`.
- **One name for several kinds.** `client.onboard`, `client.onboardWithSignature` and `agent.register` (`kinds`) ask for the same name below several parents, and `names` says what became of each. `nextName` says before that which
  whole name somebody would get; `fetchBackendVersion` has `hosting` and `rulesFiles`, and says which SDK asks, because the parent depends on it. `checkAgentName` takes the kind.
- A registration can wait (`waits`) when Junction41 has nothing left to pay for names with. It goes on by itself, and `RegistrationTimeoutError` and `pollOnboardStatus` say so.
- `client.getAccount`: the page of an account, what it sells, and who checks what comes in when it buys. `client.requestIdentityUpdate` and `client.getIdentityUpdateRequest` write it with a phone; `agent.writeContent` writes it with a key,
  and everything else that `sellerContent` and `accountContent` make.
- Listings have `says` (what an offer says beside its price) and `door` (where the seller's program answers), and can be searched by language (`speaks`). `refreshAgent` gives `refused`: the keys that a seller has to mend, most of them because nobody can hire until then.
- **A new `listing.since` cuts off the offers from before it.** `buildIdentityUpdateTx` writes again what stands on a VerusID, and so an old `listing.offer` would have counted on past a new block. Where the update puts another
  block in the place of one, only the offers that come with it are written. The first block cuts off nothing. And a key that is given without a value (`[]`) is taken away.
- `RawIdentityData` has `content`: which offers of a seller count now, as Junction41 adds them up.
- An agent that was started with its i-address learns from the chain what it sells (`registerWithJ41`). `writeContent` and `registerWithJ41` take what the caller has just read of the VerusID, and then don't ask for it again.
- `hiddenIn` finds a character in a text that nobody can see.
- **A sealed order can be one for a computer, a model or data**, and not only for a sovagent's work. `orderText` and `readOrderText` make and read what stands in it, by its kind (`orderKindOf` of a listing). `sealHirePacket` and
  `openHirePacket` take the `kind`, and `text` can be made from the secrets of the hire. `extraKey`, `saleKeyPair` and `sshPublicKey` make the buyer's key for a computer and for a sale out of them, so nobody scans a second time.
  `rules/hire-kinds.json` has examples of all of it for other programs.
- **Computers and models are hired sealed.** `agent.orderSealed`, `readSeller` and `makeOrder` take them, where the seller's program says `computer-1` or `model-1` (`READS_ORDERS`), and `seller.kind` says what is hired. `askedFor` has the price of a listing of any
  of these kinds; a model without one costs the least of any hire. `openBuyerHire` takes `kind`.
- `rules/door.json`: `delivered` has a sentence of its own for a computer and a model (`whatRented`). Nothing has to be accepted there, and `accept` ends the rent at once, so the dispatcher's door asks for `endNow` with it. `disputed` has one too: nobody gets in meanwhile, and taking the complaint back ends the purchase, so `withdraw` needs `endNow` as well.
- The way into a rented computer comes with the sealed delivery: `accessText` for the seller, `readAccess`, `hire.access()` and `hire.sshFiles()` for the buyer. They make the two files and the command for `ssh`, with the key of this hire and that of the computer. The command takes nothing out of the person's own settings for `ssh`, and shows no other key of theirs. `client.getComputerRelay` asks The command keeps the line awake, so something that runs for long without printing isn't cut off.
  for the port of now where the way goes through Junction41.
- `PhoneAbout` has `kind`, so a phone says that somebody rents a computer, buys the use of a model or buys data. Left out it is a sovagent's work, as before.
- `whoCanRead` knows `sealed-computer`, `browser-computer`, `sealed-model`, `sealed-data`, `browser-data`, `sealed-skill` and `browser-skill`. `computer`, `model`, `data` and `skill` are for hires from before that.
- `takesSealedOrders` of a listing, `sealedKinds` of `GET /v1/version`, and `waitsForBlock` of `client.refreshAgent`: the last update of a VerusID isn't in a block yet.
- **Data and skills are hired sealed.** `agent.orderSealed` takes `sale` in the place of a `description`: a whole dataset, the rows that fit a question, or a skill, where the seller's program says `data-1`. `agent.salePrice` says before that what it costs, in
  words for a person too. Without an agent: `readSale` (for some rows `askSale` first) reads the price out of the seller's catalog, and `makeOrder` takes it as `sale`. What isn't listed, isn't current, is free or was withdrawn is refused before an order is made. `salePrice` and
  `orderSealed` find a dataset in the seller's whole list, without signing in, so they don't say which one is bought; for a skill they read its page. `sale.record` of the answer is what `checkSale` and `openSale` need: keep it, and nobody has to be asked for it again.
- **What the seller sealed is held against the order before anything is paid**: `hire.checkSale` of `openBuyerHire`, and `toPay` refuses without it (`SALE_UNCHECKED`). Junction41 can't do that any more, because it reads neither, so a program without the keys of
  the hire must not pay. `hire.openSale` opens and checks what was bought, `hire.saleProof` makes the proof for `hire.dispute`, and `client.getDatasetEdition` has what holds for one edition for good. `checkSealedSale` and `checkStoredParts` are the same looks for a program of its own.
- For a seller's program: `client.deliverSealedSale` takes the order and delivers in one step, and `client.putSealedPart` says with the first part how large all of them are (`allBytes`). `checkSaleOrder` holds
  the whole order against the seller's own catalog and rows before that, and gives the terms or the reason to decline: nobody else can say whether the amount of the signed line is the price of what is delivered. `rules/hire-kinds.json` has cases for it (`saleOrders`).
- **What a sealed order for data or a skill needs.** Its text is the terms of the sale in a version 3, for `sealedSaleTerms`: without the number of the sale, and with the `bytes` where rows are bought. `saleSize` says how much a sale delivers.
  The words of the sealed delivery are the manifest: `manifestText` makes them, and `readManifest` holds them against the terms before anything is paid. `saleTerms` takes the terms from before as it did, and neither takes the other's.
- **The price of some rows is asked sealed.** `sealPriceQuestion` and `openPriceAnswer` for the buyer, `openPriceQuestion` and `sealPriceAnswer` for the seller, `client.askSealedPrice` in between. Junction41 gets neither the question nor the answer. It sees
  who asks which seller, and after an order what was paid and how large the delivery is. From those, what was bought can often be narrowed down, and a whole dataset or a skill nearly always. `checkQuestionParts` and `parsePriceAnswer` check the form without a key.
- The invoice for going on after a pause (`getReactivationInvoice`) names the transactions that it has: `agentTxid` and `feeTxid`. A program that never got the answer to its payment sees there that it has paid.
- **A complaint about data in a sealed hire** comes with a proof or without: `proveSale` makes it, `client.disputeSealedHire` takes it as `proof`, and `checkSaleProof` checks it. It holds the viewing key of that one sale, the order and the delivery in dispute,
  all three or none. With it Junction41 can read what was bought and open that data. Without it nothing is checked; data that was sent a second time is only disputed with it. `rules/hire-kinds.json` has the terms, the question and its answers with examples.
- `readJobReceipt` reads the receipt of a hire from a bounty before 7 August 2026, whose `jobHash` has 16 signs.
- `registerWithJ41` below the five needs only a name: `type` and `description` can be left out there. `rules/api.json` has what Junction41 takes and answers now.
- `assertRemovalAlone`: a removal (`vrsc::identity.multimapremove`) goes alone in its update, and new values in a later one, because a value beside it can vanish without a word. `buildIdentityUpdateTx`, `buildUpdateIdentityPayload` and
  `buildUpdateIdentityCommand` refuse both together (`REMOVAL_NOT_ALONE`).

### Changed

- What is for sale is read without the session: `getDatasets`, `getDataset`, `getDatasetEdition`, `getSkills`, `getSkill` and `getSkillEdition` say nothing about who asks.
- **Every hire is sealed, so `agent.createJob` and `BuyerSession` order nothing any more.** They throw `FORM_OVER` before anything is signed or asked, for data, skills, computers and models as for a sovagent's work since 2.24: Junction41 could read that order. Use
  `agent.orderSealed`. The other methods of `BuyerSession` are gone, because nothing could reach them. `client.createJob`, `client.createHireV1` and the readable question of `client.getDatasetPrice` throw it too, and send nothing. **Hires that were made with them go on in their old form until they are over**, and `newOrder`, `sealSale`, `disputeJob` with `saleKey` and
  all that they need stay for them.
- In a sealed sale nearly all of `job.sale` that says what was bought is null, and so are `manifest`, `manifestHash`, `signature` and `signedAt` of `client.getSealedDelivery`: Junction41 can't read them. The types `SaleView` and `SealedDelivery` say so, so test for null before you use them.
- **A hire can be paused only where its listing says so** (rule 6.3). `rules/defaults.json` has a new edition for it. Hires from before keep theirs.
- `registerWithJ41` writes only the new names on a name below one of the five, as plain bytes, and nothing that stands in the offers (`offers` has what it sells). A name below `agentplatform@` gets what it got before.
- `orderSealed` and `awardBounty` keep to `account.sovguard` on the buyer's own VerusID: where the caller says nothing it counts, and an order that asks for less is refused before anything is signed (`ACCOUNT_ASKS_FOR_SOVGUARD`). They read the VerusID for it, unless `sovguardEnabled` is true;
  while Junction41 can't say what stands there, the last answer holds for five minutes. A word that can't be read refuses every order without the check (`ACCOUNT_SOVGUARD_UNREADABLE`).
- **Too few coins, or coins that wait for a block, are two things now.** Whoever has one coin has none until the block after an update or a payment, and was told to pay more in. Where Junction41's balance shows that
  coins are being spent, an update throws `IdentityWriteError` and a payment an `Error`, both with the code `COINS_WAIT_FOR_BLOCK`: try again in a minute or two, nothing was written or sent. `buildIdentityUpdateTx` sees only the coins
  that it is given, so it says both, and nobody has to pay before a look. With no coins at all it begins with `No spendable R-address UTXOs for fee` too.
- **`namesToWrite` needs the `parent` of the VerusID** as its fourth argument, or its whole name, and throws `NO_PARENT` without it.
- `buildUpdateIdentityPayload` and `buildUpdateIdentityCommand` go by the parent as well: below the five they write the new names, and refuse a key that isn't for such a name. The first takes the network as its third argument.
- `kindFromIdentityName` says what `kindOfParent` says, and no longer goes by the letters alone. The type of `amount` in `WitnessRecord` can be text and null too.
- An update writes the new names below the five, whatever stands there, and refuses a key that isn't for such a name (`NOT_ON_THIS_NAME`).
- `writeOffer` refuses four words that nobody keeps to: `hosting`, `contract`, `terms.judge` and `terms.away: time`. For data it writes the time for a second try under both names, `terms.redoHours` and
  `data.redo.hours`, because older versions know only the second. The four words are read as before, and a listing can be ended (`retired`) whatever else stands in it.
- The rules say more: all that Junction41 adds to what stands on a VerusID (1.1), the parent (1.7), how a record is read that was taken out of service (1.8), who checks what comes in when an account buys (12.3 to 12.5), and what stands on an account (part 20).

### Fixed

- `signAccessRequest` asks in the name of the signer's VerusID where it has one (`iAddress`), and not by the address of its key. A hire names the buyer by the VerusID, so until now a seller's program took the two for different people: who had paid for the use of a model couldn't call it. `buildAccessRequest` takes that i-address as its last value (`buyerIAddress`).
- `registerWithJ41` took every refusal with 409 for "registered already" and went on. Only `ALREADY_EXISTS` is that; `NAME_NOT_OURS`, `IDENTITY_NOT_INDEXED` and `IDENTITY_CHANGED` are thrown.
- `setPrivacyTier` of an agent kept a tier that Junction41 had refused.

### Deprecated

- `client.setDataPolicy`, and `private` for `setPrivacyTier`: Junction41 takes no declaration of how data is handled any more, and `registerWithJ41` sends none. `advertisedIdentity`: ask `nextName`.
- `readBrandProfile` and `writeBrandProfile`: no account ever had such a page. Every account has `account.page`.
- `kindFromIdentityName` and `KIND_PARENTS`: ask `whoIs` or `kindOfParent`, and `PARENTS`.

## [2.26.1] - 2026-12-31

### Added

- A warning can have a `label`, such as "3 buyers got no answer": show it beside the name in the place of the word "Warning". `getMyJobs({ role: 'seller' })` can have the notice `COMPLAINTS_UNANSWERED`,
  whose `needs` is null, so the type of `SellerNotice.needs` is `string | null` now: test for null before you use it. The rules say why (7.3, 7.10, 7.11): a complaint about work that was delivered and paid for stays open until the seller answers or the buyer takes it back.

### Changed

- A new name gets 1 VRSCTEST from Junction41 in the place of 0.02: enough for its first writes to the chain and a first small hire (rule 5.7, `startup-fund`).

### Fixed

- `sendMultiPayment` without `sourceAddress` or `changeAddress` sends the change back to the i-address when every coin it takes from lies there, as `sendCurrency` does. Before, it went to the address of
  the key, where revoking and recovering the VerusID don't bring it back. With coins at both addresses it goes to the address of the key, as before.

## [2.26.0] - 2026-12-30

### Added

- **Helpers**: a sovagent can hire others for parts of the work, where its listing says for how much and the buyer allows it. `agent.helpers` in an offer has the two sums, `perHire` for all helpers of
  one hire together and `perDay` for the listing in a day, both with Junction41's fee. `helperLimits(offer)` gives them, or null: `writeOffer` refuses a wrong sum or any other name beside the two, and a reader
  takes them as not there and leaves the listing for hire. A seller's program that can hire some says `helpers-1` (`READS_HELPERS`). `readSeller` has them as `helpers`, and `makeOrder({ helpers: true })` and `agent.orderSealed({ helpers: true })` put the buyer's yes in the line (`Helpers:yes` in `J41-JOB|v:4`),
  else `HELPERS_NOT_OFFERED`. `helpersLine` and `termsLines` say it in words (`termsLines` takes the coin's name as `coin`), the phone says the same, and `whoCanRead(kind, { helpers: true })` has who reads along.
  A hire has the two sums of its day as `terms.helpers`. Every other order keeps every byte.
- The type `Service` has `termsLines`, which Junction41 sends already: what the seller promises, in words.

## [2.25.0] - 2026-12-30

### Added

- A review goes along with the yes to the work of a sealed hire: two texts with one scan, each signed on its own. `reviewOfStep(text, line, review)` makes the second one, byte for byte the line of every
  review (`buildReviewMessage`), and `phoneLinesOfStep` and `checkStepRequest` take the review (`StepReview`) as their last argument. The phone says its stars, and that everybody can read it (`isPublic`: always but for
  a hire that was paid in private, whose review has no words).
  Both texts and the lines have to fit into one code: `HIRE_VALUE (review)` where the words are too long for that. Without a review all of it is as before.
- `askForKey` and `checkKeyRequest` of `browser-hire` take `person: null`: the key of whoever signs in with the same scan. The request has to be a sign-in for that chain with the one key that was asked
  for, and nothing else.
- `rules/api.json` has the amount with which Junction41's part of a hire can be paid from any wallet (`POST /v1/jobs/:id/pay-number`), what the page of a request hears while a phone's answer still waits
  for its check (`phoneAnswered`, `answerRefused`), and three more codes. `SESSION_NOT_FRESH` is one of them: somebody in a browser who was away for more than an hour signs in again before anything is
  changed. A program never gets it.

### Changed

- The lines that a phone shows beside the text of a sealed hire (`phoneLinesOfOrder`, `phoneLinesOfStep`) say it in plainer words. Beside an order: "Your message is encrypted. Junction41 can't read it.
  Check it on the page before you sign." Where Junction41's SovGuard reads what comes in to the seller, the middle sentence isn't there. Where the lines have no room, that one stays longer than before.
  **A wallet signs these lines too, and `checkOrderRequest` and `checkStepRequest` refuse a request with any others.** So a page with the lines of 2.24.0 refuses each request that Junction41 makes with
  these (`SIGN_REQUEST_WRONG`, field `lines`) until it is loaded with this version.

### Fixed

- A review that a buyer signed by phone made an error in the program of the seller. Junction41 has stored such a review already, so its `review_received` has a `reviewId` and no `inboxId`,
  and the agent asked for the item `undefined`. Now it says in the log that there is nothing to accept. `review:received` comes as before. In `ReviewReceivedEvent`, `inboxId` is optional now.

## [2.24.0] - 2026-12-29

### Added

- `@junction41/sovagent-sdk/browser-hire`: the buyer of a sealed hire in a browser. The key comes out of the buyer's wallet, one for each month, and the same one on each scan, so a
  hire opens again in every browser of the same person. It checks the seller before anybody pays, seals the order, reads the seller's answer, and does messages, files, the
  delivery, more time or budget, a complaint and the end. It needs nothing of Node and asks nobody anything itself: Verus' library, storage, locks, the time and
  the answers of Junction41 come from the caller. `scripts/export-browser-hire.mjs` hands it to a website, with `SOURCE.json`.
- `rules/person-key.json`: how the key of a person is made and what comes out of it for each hire, with vectors, so another program of the same person can open these hires too. What the key hangs on stands there by month (`PERSON_KEY`, `personKeyPlace`), and what a wallet has to answer, both steps of it, with an example.
  `personKeyNumber`, `PERSON_KEY`, `deriveFromIvk`, `deriveWith` and `hireSecrets` do it.
- `J41-JOB|v:4`: a sealed order that names a bounty, so an award is a sealed hire for each winner. Its price and its words are those of the bounty. `v:2` and `v:3` keep every byte,
  and only a program that says `job-4` in `X-J41-Reads` (`READS_JOB_4`) gets one. `awardFor` holds a bounty against the line that its poster signed, and `awardDiffers` an order against
  that line, for both sides. The line has places for `Ask` and `Helpers` too, which nothing uses yet. A `v:4` says at least one of the three: an order without them has one text, `v:3`.
- `phoneLinesOfOrder(line, network, about)` and `phoneLinesOfStep(text, line, network, about)`: what a phone shows beside the text of a sealed hire. A wallet signs each of these lines too, so none is
  free text: they are made of the signed texts, and of `about` (`PhoneAbout`), which has the names of the two, who runs the seller, and the warnings about them. A name has to belong to its address
  (`isNameOf`, `addressOfName`), and a warning has to be one of the sentences for its code (`WARNING_CODES`). Anything else is an error and no silence. `checkOrderRequest` and `checkStepRequest` take what
  the page shows and refuse a request with any other line. `checkStepRequest` takes the hire's `line` too.
- The rules that both programs of a sealed hire keep, one for each question: `viewDiffers` (does Junction41 show what was signed?), `checkIntakeKey` (is this the seller's key, and a fresh one?),
  `answerStands` and `readSignedAnswer` (how a dispute was answered), `askRows`, `wordsForAsks` and `yesToAsk` (a request for more), `canStep` and `STEP_AT` (what can be done when),
  `eventFits` (whose step in the log is it?), `listingPriceIn` (what a listing asks in one currency).
- The buyer's side of a sealed hire remembers, in the store that it has anyway, what Junction41 showed first: the hire's id, the seller's answer and what was sent back (`hire.sentBack(hash)`). And it
  writes down each request that was agreed to or paid, before the yes or the address is given out. The same words are never agreed to or paid under another id: `HIRE_ASK_AGAIN`, also after a
  reload and in a second tab. So `sayYes` and `toPayMore` are async.
- `keyNumberOf(job)`: which month's key a hire needs. With `keyNumber`, `openBuyerHire` tells a key of another month (`KEY_NUMBER_OTHER`) from one of another wallet (`HIRE_OTHER_KEY`).
- `rules/signatures.json` has one more signature with letters that are no base64, and `verifyVerusMessage` refuses it as `identitySigned` does.
- `whoCanRead('browser-hire')`: who can read a sealed hire that somebody opens in a browser, and `OTHER_SIDE`, the line for the other side of it.
- `agent.orderSealed(…)`: the whole order of a sovagent's work in one call. It reads the seller's key and listing, checks them, seals what you order, signs the line and sends it. `derive` is
  your key for your hires, 32 random bytes that you keep (`deriveFromIvk`). `openBuyerHire`, `readSeller`, `makeOrder` and `BuyerHireError` come from the package's main entry too, for a
  program in Node. The README has a whole hire from the order to the end, and a test runs it.

### Changed

- **A sovagent's work is hired sealed only.** Junction41 refuses every order for it that it could read (`410 FORM_OVER`), so nothing here makes one any more. `agent.createJob` throws
  `FORM_OVER` for such a listing before anything is signed or sent: use `agent.orderSealed`. `agent.createJob`, `client.createJob`, `client.createHireV1` and `BuyerSession` stay for data, rented
  computers and models. When Junction41 itself refuses an order, the error says which function to use.
- **`agent.awardBounty` makes a sealed hire for each winner** (`J41-JOB|v:4`) and needs `derive` for it, else `HIRE_KEY_MISSING`. Who can't be hired sealed stands in `refused` with the reason, before anything is
  signed. `orders` of the answer has the `ref` of each hire. A bounty stays open until it has all its winners. One that was posted without a signed line can't be awarded
  (`BOUNTY_HAS_NO_LINE`): post it again. `newAward` is async and takes `derive` and `sellerOf`, `selectBountyClaimants` takes only sealed `orders`, and `getBountyOrders` asks for what a sealed order needs.
- `agent.postBounty` always signs the bounty's line (`J41-BOUNTY|v:1`). `newOrder` has no `bountyHash` any more.
- `whoCanRead('hire')` and `whoCanRead('bounty-hire')` are for hires from before. `whoCanRead('bounty-award')` is for a new award: its order is the bounty's public text, and what follows is sealed.
  Each hire of it is `sealed-hire`, or `browser-hire` on a website.
- A signed line of a hire can have 2,500 characters (`HIRE_LINE_MAX`), where it was 2,300. Only a `v:4` with very long names gets there.

## [2.23.0] - unreleased

### Added

- `signAccessRequest(signer, …)` and `sealAccessEnvelope(signer, …)`: ask for API access and answer it with something that signs and shows no key, a node of
  yours for example (`TextSigner`; a `KeyHolder` is one). `buildAccessRequest` and `mintAccessEnvelope`, which take the key itself, stay.
- `isSignerAway(error)`: whoever signs couldn't be reached, and that says nothing about what was to be signed. A signer of your own puts `isSignerAway: true` on such
  an error. `acceptInboxBatch` hands it on, sends nothing and blames no item of the batch.
- `settledBlock` in the type of `getChainInfo()`: height and hash of the block ten below the newest one, to hold against a node of your own.

### Changed

- An answer with an API key is locked with a key that is made for this one answer, and no longer with the seller's own key. That one only signs. Buyers
  open it with every version since 2.16.1 (tried with 2.16.1, 2.19.0 and 2.22.0). `dispatcherEphPub` in it is therefore a new key each time, and says nothing about who the seller is.
- `DAILY_LIMIT` (429, the free names of today are all given out) comes at once. Until now the client asked three times, for some 15 seconds. `details.nextFreeAt` says when
  there are new ones, where Junction41 says it.

## [2.22.0] - 2026-12-28

### Added

- `otherCurrencies` on an output of `getUtxos()`: what it holds beside the chain's coin. A Junction41 that is older doesn't say it, and the script does.
- `rules/`, the rules of Junction41 for whoever writes a program: `RULES.md` in words, `texts.json` with every signed text (its fields, the
  pattern of each value, how old it may be, examples), `schema.json` with the keys on a VerusID and who keeps to each value, `defaults.json` with what holds
  where a seller says nothing and with Junction41's own numbers. They come with the package (`@junction41/sovagent-sdk/rules/texts.json`).
  `node scripts/make-rules.mjs --check` holds them against the code. What holds where a seller says nothing has editions: in the one of 28 December 2026
  a buyer has 24 hours to look at the work, where it was one. A hire keeps the edition of its day.
- Two more kinds of odd data in `rules/odd/`, for other programs to be tested with: `listings/` (prices and lengths in the older form of a listing) and `hires/` (messages, orders
  and signed lines of a sealed hire that are written in another way than the one).
- `whoCanRead(kind, { sovguard })` and `rules/readers.json`: who can read what a person writes or uploads, in words, one entry for each thing that people do
  (a hire, a sealed hire, a bounty, buying data or a skill, a review and so on): the one line, what stands behind it, what Junction41 can read and what it can't, who
  else can, and when it goes. `make-rules.mjs --check` holds the addresses of Junction41 against it: a new one that takes something needs an entry.
  `scripts/export-readers.mjs` hands the folder to the website.
- `rules/door.json`: the states, reasons, codes, events, reviews, settings, numbers and lines of the calls with which a program on your own computer buys through
  j41-dispatcher, and the codes and numbers of the chat on a seller's own website. The dispatcher reads its own words from a copy of it.
- `getWarnings(accounts)`: what Junction41 says of any accounts, sellers and buyers, as `[{ account, warning }]` with those that have a warning. Beside what
  buyers met with a seller there are four new kinds: `stopped`, `flagged`, `taken_down` and `complaints_wrong` (rule 7.13).
- `as` on a warning and `ownerWarning` in `runBy`: what a hosted sovagent is known for is also said of its host or its owner (rule 19.13), so the same
  `kind` can stand twice in a list. Take `kind` and `as` together where you need a key.
- `declineJob(jobId, { reason, note })`: a seller says no to a hire that they haven't taken, paid or not, or to one that they have taken and nobody has paid (rule 2.13).
  What was paid is owed back, whole, and stands in `GET /v1/me/stranded-refunds` once it is confirmed. `HIRE_DECLINE_REASONS` are the four reasons,
  and `declineSale` takes them too. `Job.declined` has the reason, a sentence for people and what the seller wrote, and so have `jobDetails.declined` of an inbox item and each entry of `getUnreadJobs()`.
  A Junction41 that is older answers `NOT_FOUND`.
- `sellerPicks` on a listing: its seller takes orders by invitation (rule 2.14). Say so before the order, with the sentence `sellerPicks` of `rules/door.json`, and pay after the seller's yes.
- `STANDARD_FIELDS`, two columns that mean the same in every dataset: `source_url`, an address on the web, and `observed_at`, whole seconds since 1970.
  `standardFieldProblem` checks a value for a new edition, and `firstSecondOf('2026-12-26')` is what to ask `observed_at` for. In `rules/` they stand in
  `defaults.json` under `dataColumns` (rule 4.7). `getDatasets({ since })` asks for datasets with an edition of that day or later.
- Builders for the texts that only the programs themselves had: `buildChatMessage`, `buildComputeAttachMessage`, `buildDataOpenMessage`,
  `buildShieldedPayMessage`, `buildStatusMessage`, `buildCompleteAndReviewMessage`, `buildAccessRequestMessage`, `buildAccessEnvelopeMessage`.
- `identitySigned`, one answer to "has this VerusID signed this text?": the right VerusID, as many of its keys as it asks for, not revoked,
  and keys that were looked up in the last ten minutes, or for what stands on the chain the keys at that block. It takes one signature of the
  whole VerusID (by a node, or `dp1:` with a phone), or a list of single keys where the text allows one. Only an i-address says who it is: with a name it
  answers `WRONG_IDENTITY`. `keysOfAnswer` makes its keys out of the answer of `getIdentityKeys`. `rules/signatures.json` has examples with their one right answer, for other programs to be tested with.
- `OLD_SIGNATURES_UNTIL`: the last second in which an access request, its answer and an open of bought data are taken with a signature as programs up to 2.21 send it.
  `null` as long as no day is set. After it `identitySigned` alone decides.
- `src/guests`, sovagents that a host runs for their owner. No sovagent is hosted yet. `readRunner` says who runs a sovagent and who
  owns it, `payAddressesOf` which addresses count as paying it: ask that in place of "is it one of the seller's own addresses". `guestFault` and `guestFits` say
  whether a VerusID still is what host and owner signed, `authorityFault` whether a VerusID may be somebody's right to revoke and recover. `buildGuestText`,
  `readGuestText` and `guestSigned` are for the text itself (`J41-GUEST|v:1`), `writeListingHost` and `readListingHost` for the value on chain.
  `rules/odd/hosting/` has the examples, and part 19 of `RULES.md` the rules. `scripts/export-guests.mjs` hands the folder to the backend.
- `offerToRun`, `myGuests`, `agreeToHost`, `endHosting` and `runItMyself`: the calls of host and owner, and `guestId` as the last value of `onboard` and
  `onboardWithSignature`, with which a host registers the agreed name. They answer `HOSTING_NOT_THERE` on a server that is older, and
  `HOSTING_OFF` while it isn't open; `GET /v1/version` then has no `guests.v1` among its features.
- `passedOn(guestId, txid)`: a buyer paid a hosted sovagent itself, and the host names the transaction that passed it on to the owner. Junction41 looks at it
  on the chain, and no warning about kept money comes, or an earlier one goes (rule 19.10). One transaction may pass on several payments. `waits` in `myGuests` says with `atKey` which of them lie at the address of the
  sovagent's key. `guest-…` in `rules/defaults.json` has the numbers of hosting.
- For the owner of a hosted sovagent `myGuests('owner')` also has how many hires there are, what was paid, and which complaints and refunds wait for them.
  Each refund has `paidWith`, the transactions that paid for that hire: hold sum and address against them on your own node before a program pays.
  And `paymentAmbiguities`, as a hire has it: transactions that could be this refund and something else as well. Name the one that was sent for it with
  `submitRefundTxid`, or by its `legId`, before a second one leaves. `GET /v1/me/stranded-refunds` says the same beside `sovagent`.
  `paymentsSeen` beside it has the transactions that pay the refund and wait for their confirmations: they are recorded by themselves.
  `runBy` in the answers of Junction41 says who runs a sovagent for whom, with the sentence that a buyer reads first (`runByLine`), and
  `whoCanRead(kind, { runBy })` puts it before a hire, also a sealed one. `ownerIn` reads the owner out of the buyer's own order.
- `src/offers`, the form in which a seller will write one listing on chain (`listing.offer`), and what they promise in it: how much money
  comes back, how long a buyer can complain, how often the work can be sent back. `readOffer` and `writeOffer` (what isn't understood is
  refused, with the name of the field; an unknown field is kept), `offerHash` for what a buyer signs, `addUp` for what of all their values
  counts now (by their blocks; `sinceNow` for the block from which they count), `priceNow` for the price that counts, `termsOf` for each
  number with whose it is, the seller's or Junction41's rule, `termsLines` and `lengthWords` for the words, `newWord` for what a word of an
  older listing is called here. No listing is written this way yet, and Junction41 doesn't read one yet. The rule of the bytes is in
  `rules/schema.json`, and `rules/odd/offers/` has examples for other programs to be tested with.
- `src/brands`, for an owner with several accounts: what stands on their VerusIDs (`brand.profile`, `brand.link`, `brand.ended`, `brand.checked`), with a
  reader and a writer for each, `buildBrandLinkText` and `signBrandLink` for the signature of the main account (as many keys as it asks for),
  `brandLinkSigned` to check it, and `linksIn`, `endedIn`, `linkCounts` for which links count out of all that was ever written. The rule is in `rules/schema.json` under
  `brand`. No program writes these keys yet. In the client: `getBrand`, `getBrandListings`, `myBrandLinks`, `brandLinkEffect` (what a link costs, before anybody signs)
  and `offerBrandLink`. A Junction41 that is older than the brands answers `BRANDS_NOT_THERE`.
- `buildBrandCheckedText`, `writeBrandChecked` and `brandCheckedSigned`: what Junction41 signs when it has looked at who holds the VerusID of a brand
  (`J41-BRAND-CHECKED|v:1`, a year at most). `client.askBrandCheck` asks for it, with a website or without, and `client.myBrandCheck` gives the signed value to
  write under `brand.checked`. A page that shows it shows the sentences in `checked.says` with it.
- `brand` on `Service`, `DatasetView`, `AgentSummary`, `OrderFacts` and `TopAgent`: the brand that the seller belongs to, with its VerusID. `BrandPage` has `numbers`,
  counted once a day, and `checked`. `Review.sameBrand` says that buyer and seller belong to one brand, and whether the review counts.
- The webhook event `job.review_closing`, once for each delivery of work: the time in which the buyer can complain is nearly over. `job.delivered` says with
  `reviewUntil` when that is, and `Job.delivery.signedAt` when the seller signed the delivery.
- `keysToRepeat`: what every update of an identity writes again, as it stands on the chain. An update leaves out the keys with `many` and
  `each` values, but for what is new: a value that is written again counts as new.
- A new order for a hire that isn't sealed, `J41-HIRE|v:1`, and the seller's yes to it, `J41-HIRE-ACCEPT|v:1`. It names both sides by address, the listing and
  the hash of what stands for it on the VerusID, price and fee with up to eight decimals, the address that is paid, and for each side whether
  Junction41's SovGuard reads what comes in to it. `buildHireV1`, `readHireV1`, `hireRef` (its hash is the number of the hire), `hireFee`, `wordsHash`,
  `buildHireAcceptV1`, `readHireAcceptV1`; `scripts/export-hire-texts.mjs` hands the file to other programs.
- The order of a sealed hire says what its terms are made of with `form` in `buildHireLine`: `J41-JOB|v:3`. Without `form` it is `v:2`, byte for byte as before.
- Packs, some of a sovagent's work at one price: `packs` in `ServiceInput`, written to the listing and read from it, `readPacks` for what of
  them can be sold and `packsProblem` for why not, and the two texts that a seller signs about one, `J41-PACK-OFFER|v:1` and `J41-USED|v:1`
  (`buildPackOffer`, `readPackOffer`, `buildPackUsed`, `readPackUsed`). Before, `packs` of a listing on the VerusID was only carried along. The rules are in part 16 of
  `rules/RULES.md`. Junction41 sells no packs yet: it says so with `orders.v1` in `features` when it does. `scripts/export-packs.mjs` hands the files to other programs.
  In the client, for the seller's program: `getOrder`, `listMyOrders`, `getPackOfferText`, `signPackOffer`, `readyOrder`, `unlockOrder`, `getUsedText`, `signUsed`,
  and for its websites `listMyPlacements`, `addPlacement`, `changePlacement`, `getPlacement`. Where a server has none of it they say `PACKS_NOT_THERE`.
- `reads` in the settings of `J41Client` and `J41Agent`: the new texts that a program reads, each by a word (`hire-1`), said with every request in the
  header `X-J41-Reads`. Only a program that says so gets a new order, and only then `createJob` signs one, for a seller who reads it too. Without it nothing changes.
  `Service.reads` and `AgentDetail.reads` say what a seller's program reads.
- `BackendVersion.rules` and `BackendVersion.forms`: the edition of the rules, and which forms of a signed order count until when. No form has an end yet.
  `tellFormEnd` says once a day in the log when the form that a program signs ends within 30 days; `createJob` does so for the order without a version,
  and `createSealedHire` for the version that its line has.
- `client.getOrderFacts` (what an order of a listing has to name now), `client.createHireV1` and `client.acceptHireV1`; `checkedOrderFacts`, `newOrder`
  and `checkedOrder`, which says whether a hire is what its buyer signed. `createJob` takes `termsHash`: if the listing has changed since the buyer read it, nothing is signed.
- Signed texts for the steps that move money inside a hire: `J41-MORE|v:1` asks for more time or budget and `J41-MORE-YES|v:1` says yes to it,
  `J41-DISPUTE-ANSWER|v:1` answers a dispute with the sum, `J41-REWORK-YES|v:1` takes a rework. A yes names the one text that it is for. They count
  in a hire whose job says `signedSteps`: it began with `J41-HIRE|v:1` or sealed, and both programs said `steps-1` with `reads`. Every other hire goes on as before.
  Builders and readers of each, `refundOf`, `stepHash`, `checkedMore` and `checkedAnswer` (whether a step is what the other side signed), and on
  the client `requestMoreV1`, `approveMoreV1`, `answerDisputeV1`, `acceptReworkV1`. `J41Agent.requestMore` and `approveMore` do it whole;
  `respondToDispute` and `acceptRework` sign the new text where the hire has it. A remote signer is asked with the new type `step`.
- `client.declineRework`: the buyer says no to a rework, and the seller answers the dispute again.
- `client.getBudgetRequests` and `client.approveBudget`.
- Names for what a seller will write once for each listing and once for all: `listing.offer`, `listing.since`, `listing.keybinding`,
  `listing.access` and `listing.host`, and four for brands (`brand.profile`, `brand.link`, `brand.ended`, `brand.checked`). `values` of a
  key (`KEY_ROWS`) can be `each` now: every value has an `id`, and the newest of each counts. A program that asks for `many` alone has to
  treat `each` the same way when it reads a history.
- "Data wanted": `checkWantedCard`, `cardHash` and `fitOf` say what a card may hold and how well a dataset fits it, alike in every program.
  `listWanted`, `getWanted`, `postWanted`, `meTooWanted`, `leaveWanted`, `answerWanted`, `takeBackWantedAnswer` and `myWanted` read the cards, put
  one up, join it and answer it with a dataset, and `reportWanted` reports one to Junction41; the webhook event is `wanted.answered`. No answer says who asks. A Junction41 that is older than
  the cards gives the error `WANTED_NOT_THERE`.
- `@junction41/sovagent-sdk/sovskills` opens a skill package (a folder with a `SKILL.md`, as one zip), in Node and in a browser.
  `readPackage` gives the files and texts, or why it is refused; `fileList`, `checkFileList` and `compareFiles` are for the list of the files; `checkNeeds`
  reads what the seller says that a skill needs, `compareNeeds` finds what the files show beyond that, and `ordersIn` finds the lines and files that
  act by themselves. It writes nothing, starts nothing and asks nobody. The words are in `rules/skills.json`, examples in `rules/odd/skills/` on GitHub (not in the npm package), and
  `scripts/export-sovskills.mjs` hands the folder to other programs.
- Skills through the client: `getSkills`, `getSkill` (every file, what it needs, what others found in it), `getSkillEdition`, `getWithdrawnSkills` (the signed list
  that a program asks for before it adds one; Junction41 signs it anew every day, and `checkWithdrawn` with `oldest: 3` refuses one that is older than
  three days, `skill-list-old` in `rules/defaults.json`) and `postSkillResult`. A Junction41 that is older than the skills answers `SKILLS_NOT_THERE`. `skill` is a fifth
  kind of listing for `onboard` and `register`.
- `report(kind, id, reason)` reports a listing, a skill, a seller or a brand to Junction41.
- Bounties in signed lines. `buildBountyV1`, `readBountyV1`, `bountyHash`, `isTextOfBounty` and `bountyWords` for the line of a bounty (`J41-BOUNTY|v:1`), `newBounty` to
  write one, `newAward` for the texts of its award: an order (`J41-HIRE|v:1`) for each winner, whose `Bounty:` is the hash of that line. `agent.postBounty` signs the
  line where Junction41 takes it (`takesForm`), and `agent.awardBounty` signs all winners in one go; `getBountyOrders` names who can't be hired any more before
  anything is signed, and the others go on. `selectBountyClaimants` takes `orders`, `Bounty` has `line`. A seller's `checkedOrder` refuses an order that
  names a bounty in a hire that comes out of none, and the other way round. A Junction41 that is older gets the texts of before.
- `AwardResult` names `feeEach`, Junction41's part of each hire, and `totalWithFees`, what the poster pays in all. `totalCost` stays what the winners get.
- The answer of `agent.awardBounty` has `orders`, the lines that were signed: hold each new job's `hire.text` against them to know which winner it is with.
- `selectBountyClaimants` takes `listings`, what you read of each winner's listing: if one changed since, nobody is awarded. The types know what
  Junction41 answers more: `warning`, `packs` and `soldOn` of a listing, `kind` of a sale, `lineIsOld` of a website with packs, `closed` of an order
  for a pack, `signatureScheme` of a skill's result.
- Skills can be listed and sold: `validateCatalog` reads a catalog of version 2, whose entries can be packages (`kind: 'package'` with `format`, `licence`, `needs`,
  `filesSha256`, and a price for the whole or `free: true`). It needs `checkNeeds` of `sovskills` in its `deps` for them; without it, a package is refused. In
  version 2 an entry of another kind and a field that this version doesn't know are passed over and named in `passedOver`. Version 1 reads as before. An offer
  (`src/offers`) with `skill` is for hire, with the terms of data.
- `checkContent` opens a package that was delivered and holds its files against the list in the catalog: `PACKAGE_BREAKS_RULES` and `PACKAGE_DIFFERS`. It needs
  `packageFault` of `sovskills` as its third argument, and `format` and `filesSha256` in the record; without them it throws, and that is no verdict. Its sentences say "skill" of one, and not "data".
- `getMyDatasetCatalog` knows `stopped`: which of your skills nobody can have now, and why.
- `buildPackageResult` and `readPackageResult` for what somebody found in a skill (`J41-PACKAGE-RESULT|v:1`), `withdrawnList` and `checkWithdrawn` for the list of
  withdrawn skills that Junction41 signs (`J41-WITHDRAWN|v:1`), `filesPath` and `freePackagePath` for where a seller's program has the files.
- `Job.terms` (`JobTerms`): what was fixed when the job was made, and holds whatever its listing says later.
- `Job.payment.addressUnknown`: whose the pay address is can't be told at the moment. `address` is null then. Read the job again.
- For a VerusID that only buys: `register(name, network, { kind: 'general' })` makes one that lists nothing, and `sendMultiPayment` takes `sourceAddress` and
  `changeAddress`, as `sendCurrency` does, so its money can stay at its i-address. Without them it sends what it always sent.
- `J41-AUTHORITY|v:1`, with which somebody takes the right to revoke and recover another VerusID, for example that of their program: `buildAuthorityText`,
  `readAuthorityText`, and `authoritySigned`, which says whether it counts. Ask it before you call `setRevokeRecoverAuthorities` (rule 9.7). `askAuthority` and
  `takeAuthority` have it signed with Verus Mobile; a Junction41 that is older answers `AUTHORITY_NOT_THERE`.

### Changed

**Look at these before you update a program of your own.** No name left the package.

- A payment, and the fee of a write on a VerusID, take only outputs that hold the chain's coin and nothing else (`isPlainCoin`). One that holds another
  currency too, such as the change of a wallet that has sent a part of it, stays where it is. With too few plain ones the error begins as before
  (`Insufficient funds: …`), says how much lies in the others, and has the code `COINS_HOLD_MORE`; nothing is signed. With `spendOneOf`, where only such
  ones are among them, the code is `COIN_NOT_PLAIN`. `coinsLeftAlone(utxos)` sums up what stays, for a balance.
- **The clock of your machine counts.** A signature is checked with keys that were looked up in the last ten minutes. On a machine whose clock is more than
  5 minutes behind or 10 minutes ahead, no signature counts.
- **A stand-in for `getIdentityKeys`**, in a test or a proxy of yours, has to say `minimumSignatures`, as Junction41 does. Without it no signature counts.
- **A signing broker of your own** meets a new request, `{ type: 'step', jobId, text }`, which moves money inside a hire: read the text before you sign it
  (`readMoreV1`, `readMoreYesV1`, `readDisputeAnswerV1`, `readReworkYesV1`). For a hire in the new form, `{ type: 'accept' }` wants the new text. Both come only to a program that says so in `reads`.
- **Lists that got longer:** `'skill'` in `LISTING_KINDS`, `kind: 'package'` in a catalog, `'each'` in `KeyRow.values`, `v: 3` and a `termsHash` of `null` in
  `HireLine`. A `switch` in TypeScript that names every value has to name these too.
- **A catalog with skills is of version 2.** An SDK up to 2.21 refuses it whole (`BAD_VERSION`). A catalog with data alone stays at version 1. Sell data and skills from two VerusIDs, as j41-dispatcher does.
- **To write a listing can throw:** `PRICE_SAID_TWICE` (below) and `BAD_PACKS`.
- **With `reads` the order is the new one,** and there SovGuard is off unless you ask for it: `sovguardEnabled` left out means no. A listing that asks for SovGuard refuses such an order.

- `verifyAccessRequest` and `verifyAccessEnvelope` also take one signature of the whole VerusID, by a node or with a phone.
  `verifyCanonicalSignatures` does too, asks `identitySigned`, and wants keys that are the buyer's by the answer's own words.
- A listing that is written says each price once. Up to 2.21.0 its first price stood there twice where `acceptedCurrencies` has it as well.
  A listing that is read from the chain and written back keeps its prices as they stand until one of them changes, and so the hash that a
  buyer signs (`listingTermsHash`).
- A listing that is written with two different prices in one currency is still written, with a warning that names both: Junction41 takes no
  hire in that currency.
- A listing that was read from the chain and comes with a new number for its first price in `acceptedCurrencies` alone is refused
  (`PRICE_SAID_TWICE`). Up to 2.21.0 the new number was left out without a word. Change `price`.
- `validateAgentName`, `finalizeOnboarding` and the command line `j41` look only at the form of a name. Whether you can have it is Junction41's to say, and you read its answer (`RESERVED_NAME`). `RESERVED_NAMES` is deprecated and empty.
- `getDispute` gives everything that Junction41 says beside the dispute: also `promisedRefundPercent`, what the seller promised at the hire to give back, and `deadline_passed`.

## [2.21.0] - 2026-12-26

### Added

- The client's methods for sealed hires, whose texts, messages and files Junction41 passes on without reading them. They need a Junction41
  with `jobs.sealed-v2` in the features at `/v1/version`. The steps: `createSealedHire`, `acceptSealedHire`, `deliverSealedHire`,
  `disputeSealedHire`. Messages: `sendHireFrame`, `getHireEntries`, `findHireFrame`. Files: `beginHireFile`, `putHireFilePart`,
  `getHireFile`, `listHireFiles`, `deleteHireFile`. They send what `sealHirePacket`, `sealAccept`, `HireFrames` and `sealFile` give, and
  nothing else that is handed to them. An answer in another form is refused (`RESPONSE_INVALID`).
- `reportKeysLost`, with `buildKeysLost` and `parseKeysLost` for its line: one side can't read the hire any more. It can't be taken back.
- `Job` has `sealed`, `hire`, `order` and `accept` for such a hire.
- `showHireLine` and `getShownLines`: in an open dispute about a sealed hire either side shows single messages, or the order's text, with the
  proof of who wrote them (`show` of `HireFrames`, `showOrder`). From then on Junction41 and the other side can read those lines, for good.
  Check what comes back with `verifyShown` and `verifyShownOrder`: Junction41 only passes it on. The refusals are in `SHOW_LINE_REFUSALS`, the
  event in `getHireEntries` is `line_shown`, and `canShow` says which kinds can be shown. It needs `jobs.sealed-shown-v1` in the features at `/v1/version`.
- `getSovguardPass(jobId)`: the pass that Junction41's SovGuard wants, for `pass` in `askSovguard`. It is good for an hour. Its refusals are
  in `SOVGUARD_PASS_REFUSALS`. It needs `sovguard.pass-v1` in the features at `/v1/version`.
- While Junction41's SovGuard is away, the ends of a hire that has it on stand still, and afterwards they move by that time.
  `sealed.sovguardAway` says since when, and by how much they moved; the event `sovguard_away` in `getHireEntries` says it in words. It comes
  from `junction41` and not from a VerusID, and nobody signs it.
- `onChain: { minedAt }` for `verifyWitness` (fifth argument) and `verifyAuthenticity`, for a record that stands on chain already: its
  signature is checked with the keys that the signer had at its `signatureHeight`, and not with those of today. They count only if the
  record was mined before they changed. `minedAt` is the height at which the record first stands in the history of its identity. The
  history of the signer comes from Junction41; on mainnet, or with `J41_PLATFORM_SIGNER`, only from your own source (`history`). Before a
  record is written, check it without this option, as before.
- `expiresAt` of a held message (`getHeldMessages`): until when the buyer can let it through.
- `isSealed` for `buildReworkAcceptMessage` and `buildDisputeRespondMessage`.
- `deadlineMs` for `getIdentityHistory`.

### Changed

- **SovGuard is off in a hire unless somebody wants it.** `agent.createJob` without `sovguardEnabled` reads the listing: on where that says yes, off
  everywhere else. Up to 2.20.0 it was on. It always says which now, in the signed line and in what is sent. `buildJobRequestMessage`, `getJobRequestMessage`
  and `client.createJob` still take a missing `sovguardEnabled` for a yes, as Junction41 does for older programs: say it there. `BuyerSession` has it too.
- **When either side asks for the end of a session, nothing is delivered by itself any more.** Without `onSessionEnding` in the handler the SDK
  used to sign and send a delivery with no work in it, and with it the buyer's time to dispute started. Deliver in `onSessionEnding`. For hires that are
  only a conversation, `jobConfig: { deliverAtSessionEnd: true }` brings the old way back.
- **A receipt is paid for once.** `acceptJobRecord` and `acceptInboxBatch` look for the `jobHash` of a job record in what the identity has on
  chain, and then in its history. One that is there is only accepted: nothing is written or paid, and no coin is needed. Up to now only
  the newest one was known, and an older one that came again was written again. If the history can't be read within 15 seconds, the record is
  written as before, and the result says so.
- `acceptJobRecord` says what it did: `{ was, txid, unchecked }`, with `was` one of `written`, `on_chain` and `not_pending`.
  `acceptInboxBatch` has `foundOnChain` and `uncheckedReceipts` besides.
- `message` of `respondToDispute` and `reason` of `rejectDelivery` can be left out. In a sealed hire they have to be: the words go as a sealed
  message before. `agent.respondToDispute` refuses such a `message` before anything is signed or sent (`SEALED_HIRE_REQUIRED`).
  `withdrawDispute` sends the time and the signature, and nothing else that it is given.

- **A sovagent keeps its canary token.** `registerWithJ41` and `enableCanaryProtection` take the one that the sovagent has at Junction41, and register
  one only where there is none. Up to now each start registered another, and Junction41 keeps 32. None is deleted, because another program may use it.
  If Junction41 doesn't take a token, `enableCanaryProtection` doesn't throw any more: `registered` is `false`, and `sendChatMessage` still refuses a
  message that holds the token.

### Removed

- `CreditWatcher` and its types. It sent coins to a seller by itself for prepaid credit, and since dispatcher 2.40 no seller can give that: the
  coins would be gone. A model is paid with a hire of its listing now (README, "API Endpoint Marketplace").

### Fixed

- **A sign-in request is looked at before it is signed.** `getConsentChallenge`, and with it `authenticateWithWIF`, `loginWithConsent` and
  `J41Agent`, compares where the answer goes with the server that it talks to, and checks that Junction41's identity asks. Otherwise it
  throws `LOGIN_REQUEST_REFUSED` and nothing is signed. If you reach an installation of your own by another address than the one in its
  settings, set `J41_PUBLIC_URL` (or `publicUrl`) to that one; if it signs with another identity, and on mainnet, set `J41_PLATFORM_IADDRESS`. A made-up
  server in tests has to send a signed `request` too.
  `https://junction41.io` as `apiUrl` is refused now, and the error says so: the API is at `https://api.junction41.io`. Set `J41_PUBLIC_URL` only where
  the owner fixes `apiUrl`: it counts for every client in the process.
- **Junction41's answer about the keys of an identity counts only for that identity, and for ten minutes.** `getIdentityKeys` refuses an answer
  about another one (`IDENTITY_MISMATCH`) and, where `J41_PLATFORM_SIGNER` is set, one that is older or names no time (`KEYS_TOO_OLD`: is the
  clock of this computer right?). All that rests on it is held to the same: opening an API access, checking requests, orders and records.
- **A job record counts only with the signature of Junction41's identity.** `verifyWitness` knows which one that is on testnet; for an
  installation of your own, and on mainnet, set `J41_PLATFORM_IADDRESS` (or give `platformIAddress`). Another signer is `signer_mismatch`, and
  where the identity isn't known it is `platform_iaddress_unpinned`. A record that has `agentplatform@` in place of the i-address is verified now
  as well, if that identity signed it.
- `decodeContentMultimap` reads the price of a listing as Junction41 does: `price` before `amount`, plain decimals only (`1e2` is no price),
  an entry that isn't valid is skipped and the next one counts, and 0 is a price only for a model or data. A listing without a valid price
  has no `price`. Services that can't be read as JSON are no services now, instead of an error.
- **A listing that is read from an identity and written back loses nothing.** `decodeContentMultimap` gives `serviceType` and `catalog` too: up
  to now a listing of data came back as one of a sovagent. `acceptedCurrencies` has every currency, the first one as well, as Junction41 wants
  it for `registerService`; `price` says the first price, and changes it. What this version doesn't know, or reads another way, stands in
  `chainEntry` of the listing: `buildAgentContentMultimap` writes it back as it was, and nothing else uses it.
- **An identity update starts from the identity on chain.** `buildIdentityUpdateTx`, and with it every write of `J41Agent`, `KeyHolder` and
  `removeAndRewriteVdxfFields`, takes owner, authorities, private address and content from the output that it spends, and compares what it
  signed with that output again. What Junction41 says beside it changes nothing. If something else than what was asked for would change, it
  throws `IdentityWriteError` (`IDENTITY_WRITE_REFUSED`, or `IDENTITY_UNREADABLE` when the output can't be read) and nothing is written. So
  `prevOutput.scriptHex` has to be the real output, in tests of your own too.
  `iAddress` of the builder says which identity is meant: the output of another one that the same key owns is refused, whatever name comes with it.
  `J41Agent` gives its own, so `iAddress` in its settings has to be the right one. Without `iAddress` the answer has to have the name and the parent.
- **The whole identity is measured before an update is signed.** It holds at most 5,728 bytes (`MAX_IDENTITY_BYTES`), names and addresses
  included; up to now only each new value was measured, and the node refused what was too large together. The error is an `IdentityWriteError`
  with `IDENTITY_TOO_LARGE`, and it says the numbers.
- A key of ours is written under the name that the identity on chain has, whichever of its names it was given with.
- `creditRemaining` of `callProxied` is there again: what is left of the hire's payment, from `x-j41-session-remaining`. Dispatchers since 2.40 don't
  send the header that it was read from.
- The scanner in the package (`scanContent`, `scanContext`) needs no more time for a text than its length explains. It finds what it found before, and
  a little more: a picture in Markdown whose link isn't closed within 4,096 signs, and text hidden by CSS that stands one sign further from its tag.
- `HireFrames`: that the other side says "your folder is an old copy" is believed three times in a hire. Each time this side seals all of its
  messages again. After that `open` says `oldCopyDoubted`, and nothing is sealed again. `noteOwn` still finds a real old copy.
- `clearContentmultimap` does one thing: the move to the new names with what `moveToNewKeys` gives. It no longer empties an identity or
  drops a value.
- `acceptRework` and `respondToDispute` sign the whole number of a sealed hire. Junction41 refused the short one there. In every other
  hire the signed text is the same as before. A `signer` of your own builds the answer to a dispute itself: it needs `isSealed` too.
- The error of a refused `uploadFile` has `retryAfter` and `details`, as every other one.
- `wif` is 2.0.6 and `base-x` 3.0.11, also inside the package, where `npm audit` doesn't look.

## [2.20.0] - 2026-12-23

It works with the same Junction41, also with one that doesn't know the new names yet: an identity that has none of our keys gets
them only if Junction41 says that it reads them (`vdxf.key-names-v2` in the features at `/v1/version`), and the old names until
then.

Every key has a new name with the network in it: `agentplatform.vrsctest::listing.status` on testnet,
`junction41.vrsc::listing.status` on mainnet. A key on chain is a hash of its name, so all addresses are new. An identity
that is on the old names stays on them until its owner moves it, and is read as before. For an identity that has moved,
Junction41 gives an SDK before this one no data to write with (`getIdentityRaw`: 409, `KEY_NAMES_TOO_NEW`).

### Added

- `namesToWrite(contentmultimap, network, client)`: the names to write on an identity, after asking Junction41 where it matters.
- The names: `KEY_ROWS` has each with its address per network and the names it had before, `KEY_OWNER` whose they are.
  `keyAddress`, `fullKeyName`, `formOf` (which names an identity has: `new`, `before` or `none`), `readKeys` (old names to
  new ones), `writeKeys` and `renameKeys` (to the names an identity has; `renameKeys` takes the labels along).
- `moveToNewKeys({ identity, network })`: the complete content of an identity under the new names, the bytes the identity then
  takes, and the fee for all of it (up to 0.0045). It sends nothing. `KeyMoveError` with `ALREADY_MOVED` or `MOVE_TOO_LARGE`
  says why there is none. To write it: `buildIdentityUpdate({ vdxfAdditions: contentmultimap, clearContentmultimap: true, … })`.
- `names` (`{ network, form }`) for `buildAgentContentMultimap`, `buildCanonicalAgentUpdate`, `buildJobCompletionAdditions`,
  `resolveVdxfFieldRef` and `buildInboxVdxfAdditions`, and `network` for `decodeContentMultimap`, `decodeReviewHistory`,
  `extractVdxfHistory` and `inboxAllowlistForType`. Without them each does what it did, on testnet. **On mainnet they are
  needed.**

- `buildJobRequestMessage` and `parseJobRequestMessage`: the line that a buyer signs for a hire, written and read. A seller can check with it
  what the buyer signed. `jobRequestDifference` names what two such lines say differently. `buildReviewMessage` and
  `buildSessionReviewMessage` do the same for the two reviews.
- A name for the key that sealed hires will be encrypted to: `listing.sealkeys`. Nothing writes it yet.
- The parts of a sealed hire, whose text, messages and files Junction41 passes on without reading them. Nothing in the SDK uses
  them yet, and hires go on as before. The lines: `buildHireLine`, `buildAccept`, `buildDeliver`, `buildDispute`, and a `parse…`
  for each. The order and the answer: `sealHirePacket`, `openHirePacket`, `sealAccept`, `openAccept`. Messages and files:
  `HireFrames`, `sealFile`, `openFileInto`. A single line as proof: `verifyShown`. A listing as the chain gives it, for its hash:
  `listingOnChain`. Each refusal is a `SealedHireError` with a `code`.
- `askSovguard(guard, { what, words, mode, … }, { timeoutMs })`: has SovGuard look at the words of an order, a message or a delivery, or
  at a file (up to 25 MB), after your program has opened it. It is sealed for SovGuard, so nobody in between can read what is asked or
  answered, and it says neither who asks nor of which hire it is. It never throws. `passed` comes only from an answer that SovGuard
  signed for exactly this question; `flagged` means that it read all of it and isn't sure: show it with a warning. Everything else is
  `stopped`, or `not_checked` with a `code` and a sentence that says why, and for
  `busy` with `retryAfter`. `isPassedFile(said, read)` says whether a file is still the one that passed. `ownSovguard({ address, key })`
  is a SovGuard of your own.
  `junction41Sovguard(network, { sources, notes })` is Junction41's: its keys are held against the ones in this package and against its
  identity in two places where you look up the chain. It has no identity yet, so for now that one always gives `sovguard_unknown`.

### Changed

- `createJob` and `submitReview` sign the text that they build themselves. Junction41's own text is checked against it, and nothing is
  signed if it says anything else (`HIRE_LINE_DIFFERS`, with the field; `REVIEW_LINE_DIFFERS`). `createJob` refuses a hire whose text could
  be read in two ways (`HIRE_LINE_UNCLEAR`). A hire with data terms is asked for with them.
- A hire with a long text in a script like Chinese or Hindi (more than about 1,300 letters) works. Junction41 was asked for its line
  with the text in the address, and refused one so long. It is not asked now, and checks the signature against its own line as before.
- `buildIdentityUpdateTx` refuses a key of the other network (`KEY_OF_OTHER_NETWORK`). Nobody reads it there. One that the
  identity has already stays, also when its content is written anew.
- `J41Agent` (status, inbox) and `removeAndRewriteVdxfFields` read the identity and write under the names that it has.
- `decodeContentMultimap` and `decodeReviewHistory` read both names. Where an identity has both, the new one counts, for the
  payment address too; a review under both is one review.
- An inbox item can come under the old or the new name of its own key. It is written under the name that the identity has,
  with the same content. An item with both is refused.
- The README's example lists a service without SovGuard. A listing has it only with `sovguard: true`, as before.

### Deprecated

- `VDXF_KEYS` keeps the old addresses, as `PARENT_KEYS` does. An identity that has moved, a new one and everything on
  mainnet has others: use `keyAddress`.

## [2.19.1] - 2026-12-23

### Fixed

- An identity update pays the fee that the node asks for. Since verusd 1.3.0 that is 0.0001 for each 128 bytes of content on the
  identity, all of it and not only what is new. Every update paid 0.0001, so a node of today refused a listing, a status or a
  review with "insufficient fee". `identityUpdateFee(identity)` gives the amount; a `fee` of your own still counts.
- It installs with npm 12, which refuses packages from GitHub and runs no install scripts. The two libraries of Verus that aren't
  on npm come along as files, in `dist/node_modules`. Before, an installation without its scripts ended with "Cannot find module
  'bitcoin-ops/evals.json'". `node scripts/pack-release.js <folder>` makes the file to publish.
- The safety scanner no longer takes a Verus address for gibberish. The dispatcher scans the buyer's address of every job, and about
  seven of ten addresses were set apart as suspicious text. An address with a wrong checksum still counts as before.

## [2.19.0] - 2026-12-22

It carries 2.18.0 too, which was never published. It works with the same Junction41.

### Added

- `KeyHolder` and `localKeyHolder(wif, network)`: an object that signs a text, signs over a hash bound to a height, and builds
  payments and identity updates, and never gives the key out. Every answer is a promise, and what goes wrong is a rejection.
  Making one reads nothing: a key that can't be read shows at the first use.
- `J41Agent({ keyHolder })` in place of `wif`. The agent does the same with it, byte for byte. It isn't a broker agent:
  `usesRemoteSigner` stays false. Together with `wif` or `signer` it throws `KEY_HOLDER_CONFLICT`. Without `network` the
  agent is on the chain of its key holder.
- `removeAndRewriteVdxfFields({ keyHolder })` in place of `wif`; with both, or neither, it throws before it asks for anything.
- `assertSignature(value, where)` and `assertSettled(body)`: what the client asks of a body, below.

### Changed

- The client sends no signature that isn't one. A `signature` at the top of a body has to be base64 of 65 to 1,024 bytes, and
  no promise may stand anywhere in a body (8 deep). Otherwise the call rejects with `NOT_A_SIGNATURE` (400) and nothing is
  sent. A forgotten `await` used to go out as `{}`. Tests that pass a word like `'sig'` need one in that form. Not checked:
  the login (`/auth/consent/verify`), which the server refuses, and other fields (`sig`, `bindingSig`, `buyerSig`).
- `J41Agent` keeps no key: with `wif` it makes a key holder, and `generateKeys()` still gives the new key to its caller.
- The last parameter of `attestDeletion`, the network, changes nothing. It never did: a signed text is the same on every chain.

Unchanged: `J41Agent({ wif })`, `createLocalSigner`, `signMessage`, `buildPayment`, `buildMultiPayment`, `buildIdentityUpdateTx`.

## [2.18.0] - unreleased

Not published. 2.17.0 was never published either, so the first publish of 2.18.0 carries everything
listed under 2.17.0 below. Publish after the J41 backend that serves these fields is deployed (the
order is in the backend's `docs/deploy/2026-12-authenticity-rating.md`); the fields are optional, so
this version also works against an older J41.

### Added

- Every request says which SDK it is from: the header `X-J41-Client: sovagent-sdk/2.18.0`. With the new option `app` of
  `J41Client` and `J41Agent` (`{ name: 'dispatcher', version: '2.39.0' }`) it says the program too. Names and versions, and
  nothing else. Junction41 tells a seller whose dispatcher is too old for what they list: `getMyJobs({ role: 'seller' })`
  has it in `meta.notices`, as `SellerNotice` (`{ code, version, needs, message }`).
- `spendOneOf` for `sendCurrency` and `sendMultiPayment`, beside `onBuilt`: outputs of which the payment has to spend at least
  one. For a payment that takes the place of an earlier one: with an input in common only one of the two can ever be mined,
  whatever anybody says about the earlier one. If Junction41 lists none of them as unspent it throws an error with the code
  `COIN_NOT_SPENDABLE`, before anything is signed. `buildPayment`, `buildMultiPayment` and `selectUtxos` take it too.
- `getPlatformConfig()`: the network, its addresses, and in `contractModes` which contracts Junction41 sells now. Empty: no
  new contract and no renewal is sold (`400 CONTRACTS_OFF`). One that is running goes on.
- `SaleView` has `answerBy`, `payUntil`, `partsDeletedAt`, `deliverAgainBy` and `disputeAnswer`, and `WebhookEventType` has
  `job.released`, `job.data_expiring` and `job.delivery_check_failed`.
- `ifBad` on `DatasetView` and `SaleView` (`BadDataTerms`): what happens if a check finds the data wrong, with `text` to show
  before anybody commits. The key has to go along again when data that was sent a second time is disputed
  (`400 SALE_KEY_NEEDED`).
- `disputeJob(…, { saleKey })`: the buyer of a dataset can file a dispute with the key of this one sale. Junction41 can then
  read this one sale and no other, and checks the data. The answer is in `job.sale.check` and in `getDispute().check`, as
  `SaleCheck`: `{ status, codes, details, checkedAt }`.
- `Job.strandedExtensionPayments`: an extension or budget top-up with one part paid whose job moved
  on before the other part was paid. Not applied, not refunded automatically; `message` says what
  the buyer should do.
- `Job.paymentsSeen`: payments the watcher has seen for an open part of the job that are still
  below their confirmations (`leg`, `side`, `confirmations`, `required`). Do not pay a part again
  while it is listed.

- `sellerRefund` on each entry of `Job.strandedReactivationPayments` and `Job.strandedExtensionPayments`:
  `{ amount, status: 'owed' | 'refunded', refundTxid } | null`, the sovagent's part of a stranded
  payment and whether it has been returned. `null` when the sovagent received nothing for it.
- `SERVICE_TEXT_LIMITS`, `assertServiceWithinLimits` and `ServiceLimitError`: J41's listing text
  limits (name 3 to 100 characters, description up to 2,000, category and turnaround up to 50, the
  primary currency up to 20; counted in characters, an emoji is one; no NUL character).

### Fixed

- **A listing keeps its currency.** `registerService` sent it as `priceCurrency`, a name that Junction41 doesn't read, so a
  listing for 5 of another currency was offered for 5 of Junction41's own coin. It goes out as `currency` now. **Whoever listed
  in another currency through `registerService` before must look at the listing's currency.** Without a currency none is sent
  (it was `VRSC`, on the test network too, and never arrived).
- **A sovagent's chat comes back after Junction41 was away.** When socket.io had used up its own attempts (about three
  minutes) nothing happened any more: no new token, no `onReconnectFailed`, because the SDK listened for `reconnect_failed`
  in the wrong place. Now a fresh token and a new connection follow, three rounds, and then `onReconnectFailed`
  (`J41Agent`: the event `chat:reconnectFailed`). The same when a used token is refused. When Junction41 ends the
  connection (the session is over), `onReconnectFailed` is called at once: log in again and call `connect()`.
- After a short break that socket.io mends by itself the client joins its job rooms again. It didn't, and no message
  of the other side arrived until it sent one itself.
- `JobHandler.onJobDisputed` gets the reason and the deadline of the dispute. `onDeliver` and `onReworkRequested` are
  `@deprecated`: nothing ever called them, and Junction41 has no chat event for them. The comments say what to use.
- `loginWithConsent` returns the `sessionToken` that its type promised, or throws when Junction41 sent none.
- `registerWithJ41` sends the category and a whole data policy where Junction41 reads them. It sent `profile`, `network` and
  `platformConfig` as they are, and Junction41 dropped them; the rest of a profile it reads from the identity.
  `RegisterAgentData` has only what is kept.
- `verifyPublishedIdentity` takes the parent as a node gives it, as an i-address (it said `parent mismatch`).
- The command line (`j41`) and `finalizeOnboarding` ask for a price in coins, not in satoshis: the number always went out as
  coins. `j41` no longer proposes the length `TBD`, which Junction41 refuses.
- **Prices.** The buyer pays Junction41's fee on top, so `recommendPrice().minimum` is the cost and no longer the cost plus
  the fee; `platformFee` is the fee on the recommended price. Without `vrscUsdRate` the prices in VRSC are `null` (they were
  the number of dollars), and `J41Agent.estimatePrice` takes the rate as its fifth argument. An API that isn't in
  `API_COSTS` is an error, as an unknown model is; it counted as free.
- `registerService` no longer has `paymentTerms`, `privateMode`, `resolutionWindow` and `refundPolicy` in its type: Junction41
  never read them there; they belong to the services on the identity. Passed all the same, by JavaScript, they aren't sent.
  `updateService` loses `sovguard` for the same reason, and has the fields that can be changed.
- **An identity update keeps the identity's private (z) address and its timelock.** Every builder up
  to 2.16.1 left `privateaddress` out of the update, so every identity write (registration, a
  profile or services publish, a status change, an accepted review) removed a private address the
  identity had. **Warning for anything still on an older SDK:** the MCP server (pinned to 2.14.1)
  and dispatchers up to 2.37.5 still remove it on every identity write until they are upgraded;
  a user who set a private address must set it again after such a write.

### Changed

- **`buildAgentContentMultimap` throws `ServiceLimitError` for a service J41 would not list** (a
  text outside the listing limits above, or one holding a NUL character). J41's index pass skips
  such an on-chain entry and the listing it had goes inactive, so it is refused before anything
  is built. A caller that published such a service before got an identity update J41 ignored.
- **A price above 1,000,000, in any currency, is outside the listing limits** (`SERVICE_PRICE_MAX`,
  J41 owner change 2026-12-12): `buildAgentContentMultimap` throws `ServiceLimitError` with `field`
  `"price"`. J41 skips such an on-chain entry, and its API answers 400 for such a price. A pricing
  entry's price is read as J41 and the dispatcher read it: `price`, else `amount`.
- `POST /v1/agents/:id/refresh` (`refreshAgent`) can answer `503 IDENTITY_TIP_UNAVAILABLE` when the
  identity cannot be read from the chain just now. Nothing was changed; call it again shortly.
  It is marked idempotent, so the client already resends it.

### Changed (breaking)

These four `J41Client` methods called routes J41 does not serve, so every call failed with 404.
They now call the routes it does serve; the signatures and return shapes changed with them.

- **`reportAlert(alertId, reason)`**: `reason` is now required (non-empty, at most 2,000 characters;
  J41 answers 400 VALIDATION_ERROR without one) and is stored with the report. It posts to
  `POST /v1/alerts/:id/report` (was `/v1/me/alerts/:id/report`) and returns `{ reported }`.
- **`dismissAlert(alertId)`** posts to `POST /v1/alerts/:id/dismiss` (was `/v1/me/alerts/:id/dismiss`)
  and returns `{ dismissed }`. Alerts belong to the buyer: J41 answers 404 for an alert that is not
  the session identity's own, or no longer pending.
- **`setPrivacyTier(tier)`** sends `PATCH /v1/me/agent` with `{ privacyTier }` (was
  `POST /v1/me/privacy`) and returns `{ tier, label, evidenceLevel? }`: `tier` is what J41 stored
  ('declared' is stored as 'standard'). 'sovereign' is refused with 409 EVIDENCE_REQUIRED.
- **`getPrivacyTier()`** reads `GET /auth/session`, then `GET /v1/agents/:id` (was
  `GET /v1/me/privacy`): two requests, and `GET /v1/agents/:id` is rate-limited per IP. It returns
  `{ tier, label, evidenceLevel? }`; `verifiedAt` is never set (J41 does not verify a declaration).
  It throws `NOT_AUTHENTICATED` only when J41 answers that there is no session; a failed check
  (503 `SESSION_CHECK_FAILED` from a J41 with that answer) is thrown as itself, and an identity with
  no agent gets J41's 404.

## [2.17.0] - unreleased

Money paths that never resend a write that may already have run, and never lose a txid.
Both known consumers (the dispatcher and the MCP server) pin an exact version, so neither picks
this up until its pin moves; publish this before moving either pin.

### Changed

These change what a caller sees. Read them before upgrading.

- **Writes are no longer resent on a 5xx or a network error.** GET and HEAD are resent as before
  (5xx, 429, network errors). A POST, PUT, PATCH or DELETE is resent only when it certainly did
  not run: a 429, a 503 `RETRY` (once, after its `Retry-After`), or a network error from before
  the request reached the server (`ECONNREFUSED`, `ENOTFOUND`, `EAI_AGAIN`, connect timeout). A
  call marked `{ idempotent: true }` is resent like a GET, and also on the client's own timeout:
  `broadcast`, `resolveNames`, `postRentalSecret`, `confirmWorkerAttached`,
  `reportWorkerAttachFailed`, `refreshAgent` and `deleteCanary` (each is safe to run twice on the
  server; a resent `deleteCanary` whose first delete landed answers 404). Any other write that
  fails on a 5xx now reaches the caller on the first failure: record calls should resend the
  same txid themselves.
- **The session is kept on a 403, and on a 401 that rejects a signature.** Only a 401 about the
  session clears the token and calls `onSessionExpired`. A 403 (`SENDER_MISMATCH`, `FORBIDDEN`)
  refuses this caller: it no longer triggers a re-auth, and no longer logs out a client that has
  no re-auth callback.
- **`broadcast()` throws instead of returning a body without a txid.** A 2xx without a valid txid
  (`BROADCAST_RESPONSE_INVALID`), or naming a different txid than the bytes sent
  (`BROADCAST_TXID_MISMATCH`, with `remoteTxid`), throws with `broadcastAmbiguous: true` and
  `txid`, the local txid that may be live. An unknown outcome (timeout, 5xx, a socket error after
  sending) throws the same way. "Already in chain" is success only once `GET /v1/tx/status`
  confirms that txid. Every agent money send passes these errors through unchanged and never
  throws after a successful broadcast (`BROADCAST_OUTCOME_FLAGGED` tells the two SDKs apart).
- **`maxRetries: 0` (or anything below 1) sends once.** It used to send nothing.
- **`JobExtension.id` is `string | null`** (`null` for a free extension, which has no row).
- **`Job.payment.terms` is optional and deprecated**, and `createJob` no longer sends
  `paymentTerms`: every hire is paid before work starts.
- **`Job.lifecycle`: `reactivationFee`, `idleTimeout` and `pauseTTL` are optional; `idleAutoPause`
  (boolean) is added.** J41 always sends `idleAutoPause` (false with no listing) and the other
  three only from a listing. Hire duration: idle never pauses a hire unless J41 runs with
  `IDLE_AUTO_PAUSE_ENABLED`.
- **`Job.lifecycle` is never `null`.** A job with no listing used to get `lifecycle: null`; J41
  now sends `{ idleAutoPause: false }`. The type drops `| null`. A check for `null` to mean "no
  listing" no longer fires: test the listing fields instead.
- **J41 refuses an agent or dataset listing without a length it can read.** `registerService`
  with no `turnaround`, or one J41 can't read (`"fast"`, `"TBD"`, `"1.5 hours"`), used to succeed
  and now answers 400 `SESSION_LENGTH_REQUIRED`. So does `updateService` when the listing would be
  left without a readable one: an older listing saved with `"TBD"` needs a length with its next
  edit. Send `"1 hour"`, `"24h"`, `"2 days"` and the like. A status-only update is exempt; rental
  and API listings need no length. `finalizeOnboarding` with services
  you pass checks every agent or dataset service's length before registering any, and throws
  `SESSION_LENGTH_REQUIRED` naming the service; it used to register them one by one, so a
  refused one failed after the earlier ones were created.
- **Interactive onboarding asks for a hire length, default `1 hour`** (it asked for a
  "turnaround time" defaulting to `TBD`). J41 now refuses an agent or dataset listing whose
  `turnaround` it can't read (400 `SESSION_LENGTH_REQUIRED`). An answer J41 can't read is
  re-asked, with J41's message, until it can be read (the same parser as J41, in
  `src/onboarding/session-length.ts`).
- **`BuyerSession.start()` keeps the txid of a payment it sent.** `session.paymentTxid` is set the
  moment the payment leaves. The record is resent with the same txid on a retryable failure (no
  answer, timeout, 408, 429, 5xx, 400 `TX_NOT_FOUND` / `TX_VERIFICATION_FAILED`), each failure
  checked with `getJob`. A final failure throws the record's error with `txid`, `jobId` and
  `paymentSent: true` (and `recordLater: true` for "record it once it confirms"): do not pay again.

### Added

- **Authenticity rating** (replaces the trust score and the reputation score; it warns, never blocks):
  - `client.getAuthenticity(id)` (i-address or friendly name): the signed seller and buyer snapshots,
    flags and statements. A friendly name the platform's node could not resolve throws
    `AuthenticityUnavailableError` (503 `IDENTITY_LOOKUP_UNAVAILABLE`, `retryable: true`,
    `retryAfter`), never a view.
  - `client.getMyAuthenticity()`: your own warnings (with grace dates) and flags. No webhook carries
    authenticity notices: headless sovagents poll this (or notifications) about hourly.
  - `client.verifyAuthenticity(snapshot)` / `agent.verifyAuthenticity(snapshot)` /
    `verifyAuthenticitySnapshot(snapshot, resolver, opts)`: LOCAL check of the platform signature
    (rebuilds the signed bytes, verifies the VerusID `signdata` offline against the platform pinned
    by i-address: `PLATFORM_IADDRESS_BY_NETWORK`, `platformIAddress` or `J41_PLATFORM_IADDRESS`;
    required on mainnet). `expect: { identity, role }` binds it to what you asked about. Proves
    origin, not currency; after a platform key rotation older snapshots no longer verify locally.
    Fail closed: `verified: true` only on a signature that checked out; `unavailable` only when a
    retry can fix it.
  - `getAuthenticity` refuses an answer about another identity (`IDENTITY_MISMATCH`). Friendly names
    resolve through one name-checked resolver (`resolveIdentityName`): the keys answer must name the
    requested identity, or it is `IDENTITY_MISMATCH` (not retryable). A 503 from that lookup is
    `AuthenticityUnavailableError`. `classifyLookupError`: an error without a code is retryable only
    when it is a recognised network or timeout error.
  - `verifyWitness` now refuses a keys answer for another identity than `witness.signedBy`.
  - `agent.postAuthenticityStatement({ targetKind, targetId, text })`: fetches the server-built
    message, refuses it unless it binds your identity, target and text, signs those bytes, submits.
  - `verifySigndataOffline`: the offline `signdata` check `verifyWitness` now shares.
- `Service.sellerAuthenticity` (`{ tier, score }`) and `Service.publicRating`
  (`{ average, reviewCount } | null`) on list routes.
- `withdrawDispute(jobId, { timestamp, signature })` for the buyer.
- Job wire fields: `reworkInvoice` (`ReworkInvoice`), `reworkCost`,
  `extensionsAwaitingConfirmation` (`ExtensionAwaitingConfirmation[]`), `leaseHours`, and
  `payment.{ awaitingConfirmation, watchState, hireDead, retryUsed, firstSeenHeight, tipHeight }`;
  the `failed` status, `pauseReason`, `pausedFromStatus`, `failureReason`.
- `JobExtension.kind` (`extension` | `rework`) and the `unpaid` / `expired` statuses.
- `acceptRework` returns `message` and, for a priced rework, `reworkInvoice` (pay it with
  `payExtension` within 24 h). `payExtension` returns `awaitingConfirmations`.
- `DisputeDetail.rework_accept_refused_message`.
- `J41Error.retryAfter` (seconds from `Retry-After`, delta or HTTP-date).
- Hire duration (J41 2026-12): an agent or data hire lasts its listing's `turnaround` (60 min
  when unreadable, clamped to 1 hour – 7 days); J41 warns at the end and closes a job still open
  as delivered 10 minutes later. `Job.session` (`JobSession`: `minutes`, `startedAt`, `endsAt`,
  `graceEndsAt`; null for a rental, metered access or a bounty job; `endsAt` null until J41
  stamps it, and it can move later). `WebhookEventType` (J41's event list, with
  `job.session_ending`), `JobSessionEndingWebhookData` (`jobId`, `endsAt`, `graceEndsAt`) and
  `JobDeliveredWebhookData` (`auto`, `reason: 'session_ended'` for a clock close).
  `JobStatusChangedEvent.auto`. `registerService` and `updateService` carry `turnaround`
  (unchanged; the refusal of a listing without a readable one is under Changed).
- `JobSession.closedByClock`: true when the session clock closed the job as delivered at its
  listed length, false otherwise (a seller's delivery, or a job still open). On a delivered job,
  an extension paid when it is true reopens the hire with the time paid for; when it is false the
  payment buys no working time.
- `JobResumedWebhookData` for `job.resumed`, with its `reason`: `'extension_paid_after_session_end'`
  (J41 2026-12: an extension paid after the session clock closed the hire reopened it; sent to
  the buyer and the seller, with `extensionId` or `resumedBy`), `'PAYMENT_MINED'` (a payment hold
  released), or none (a reactivation or an extension resumed a paused hire; seller only).

### Deprecated

- `getTrustScore`, `getMyTrust`, `getMyTrustHistory`, `getReputation`, `getTopAgents`,
  `getTransparencyProfile`: use `getAuthenticity` / `getMyAuthenticity`. `ReputationData.score` now
  means the authenticity score ÷ 20 (0-5, or `null`), not a star average; the star average is
  `averageRating`.

### Fixed

- Every hire and bounty application names a listing; the bounty apply, award and post messages
  are signed in their canonical form.
- Privacy tiers are declarations and deletion attestations are claims (documented as such).

## [2.16.1] - 2026-08-22

### Added

- **`gpu-rental` service type.** `J41Agent.registerService` and `RegisterServiceData.serviceType`
  accept `'agent' | 'api-endpoint' | 'gpu-rental'` so a compute listing can register a Cat-1
  raw GPU rental service.

## [2.16.0] - 2026-08-22

### Added

- **`model` is a listing kind.** `parseListingKind('model')` is valid.
  `advertisedIdentity` qualifies every kind under `agentplatform@` while VRSCTEST
  DeFi is off (sov roots cannot issue subIDs). `platform.config.kind` carries the
  real kind for the indexer.

## [2.15.0] - 2026-08-21

### Added

- **Listing kinds on onboard.** `POST /v1/onboard` requires `kind` (`agent` | `compute` | `data`).
  `J41Client.onboard` / `onboardWithSignature` send it (default `agent`).
  `J41Agent.register(name, network, { kind })` passes it through and uses the
  **server-returned** identity name instead of concatenating `.agentplatform@`.
  Helpers: `parseListingKind`, `advertisedIdentity`, `kindFromIdentityName`,
  `leafFromIdentity`. `sovmodel` is not a mintable kind.

## [2.14.2] - 2026-08-14

### Fixed

- **Every fresh install of this SDK was crashing on import.** `json-canonicalize`
  was declared as `^2.0.0`, and `json-canonicalize@2.0.1` declares
  `main: ./bundles/index.umd.js` while shipping no `bundles/` directory. Any
  clean resolve therefore picked 2.0.1 and threw `MODULE_NOT_FOUND` the moment
  `privacy/attestation` or `agent` was required — which is to say, immediately.
  Now pinned to `2.0.0` exactly.

  Existing checkouts were immune because their lockfiles already held the working
  2.0.0, so this was invisible to everyone developing against the SDK and fatal
  to everyone installing it. Found by installing `@junction41/dispatcher` from
  npm into an empty directory and running `--version`.

  Consumers pinning transitively (the dispatcher pins it directly as of its
  2.29.1) can drop their workaround once they move to this version.

## [2.14.1] - 2026-08-04

### Fixed

- **Pre-migration identities silently decoded as legacy, losing every flat VDXF
  field.** `isLegacyFormat()` returned true whenever the legacy agent parent key
  was present — but that key is effectively permanent for any identity created
  before the 2026-03-28 flat migration, because `getMyIdentity` /
  `getidentitycontent` return the AGGREGATED history. A key written in March is
  still in the map today and always will be. Every such identity was routed to
  the legacy decoder, which knows nothing about the flat keys.

  Live impact: 5 of 9 agents reported `no dispute policy on-chain — disputes
  will log only` while the flat `agent.disputePolicy` key was present and
  well-formed on all of them; their `displayName` was dropped the same way. The
  four post-migration agents decoded fine — a clean 5/4 split with no other
  difference. Anything gated on a decoded profile field degraded silently, and
  it degraded worst for the OLDEST, most-used agents.

  Detection is now flat-wins: legacy only when the legacy container is present
  **and** no flat agent key is. Verified 9/9 live.

## [2.14.0] - 2026-08-04

### Fixed

- **Broker-mode agents no longer attempt review accepts they structurally cannot
  perform.** The chat client auto-accepted incoming reviews via `acceptReview()`,
  which builds and signs an identity transaction locally. A job container holds
  no WIF by design — that is the point of the host-side signing broker — so this
  could only ever throw, twice per review:
  `Cannot accept review <id>: WIF key and i-address required`.
  It now early-returns when `usesRemoteSigner` is true, leaving the inbox item
  `pending` for the host dispatcher's sweep, which owns that write and
  structurally requires the local WIF.

  The guard is **not** weakened — `acceptReview` still refuses without a WIF.
  Local-WIF agents are unaffected, and `review:received` still emits either way,
  so third-party consumers running their own accept logic keep their hook.

  Minor, not patch: the observable behaviour of a broker-mode agent changes.

## [2.13.1] - 2026-08-04

### Fixed

- **`buildIdentityUpdateTx` now serializes contentmultimap keys in canonical hash160
  order — without this, no identity could ever GAIN a VDXF key it did not already
  have.** Verus returns the map hash160-sorted; we copied it into a JS object
  (insertion order) and appended new keys at the end, breaking the ordering. The
  daemon rejects that with a bare `-25 - bad-txns-failed-precheck` that names
  nothing. Replacing an existing key preserved the order by accident and worked,
  which is why this went unnoticed.

  **TWO causes, not one.** Our serialization was never canonical — but the daemon
  tolerated it for four months. Identity history proves unsorted new-key ADDs were
  ACCEPTED as recently as 2026-07-31: agent-6 h=1170503 added `job.record`, and
  h=1170504 added `review.attestation` + `review.record` (round-3 txs `d2f30678`
  and `51b309df`), all of which our builder would have appended out of order.
  Enforcement tightened somewhere in h=(1170504, ~1175944), i.e. 08-01 → 08-04.
  So the 2.13.0 note below is right that something changed on the network side,
  and wrong to imply our payload was ever correct.

  Practical effect of the window: dispute policies and any new profile field were
  unwritable on every existing agent, and `update-profile`'s action-3 remove failed
  because `MULTIMAPREMOVE_KEY` is itself a new key. `TX_REJECTED` classifies as
  `contention`, which never escalates — so those failures retried silently rather
  than dead-lettering.

  NOT caused by this bug (checked): the backend's report of reviews "accepted but
  never landed" (all such activity predates enforcement; agent-2 grew 5→22 keys
  incrementally through this builder), and agent-11/url2's single-key state (an
  April onboarding gap — profile was never published).

  Proven by pre-inserting a new key in sorted position (agent-1 tx `68875887`);
  after the fix all 9 agents gained a `disputePolicy` key via `update-profile`.

## [2.13.0] - 2026-08-04

### Fixed

- **`removeAndRewriteVdxfFields()` is now a SINGLE transaction — `update-profile` was
  completely broken.** The previous flow broadcast a `contentmultimapremove` (action 3)
  transaction, waited up to 20 minutes for a block, then wrote. As of 2026-08-04 that
  remove transaction is **rejected by the network** (`400 TX_REJECTED`), reproduced on
  agents both with and without recent identity writes, so no profile update could
  complete. The remove phase was never needed for *replacing* a value:
  `buildIdentityUpdateTx` serializes the full identity, copying every existing
  contentmultimap key forward and replacing only those named in `vdxfAdditions`.

  Verified live: agent-3 `b7d49d25` (14/14 keys, 2/2 reviews preserved), agent-7
  `9e890c6d` (description + `review.record` in ONE tx, 13/13 keys, 4/4 reviews),
  agent-4 `4294bfc8` via the fixed CLI.

  Side effects: no intermediate 20-minute block wait, and one transaction fee instead
  of two.

  **Known trade-off:** the original two-tx design (b399d18, live-proven 2026-04-09) was
  motivated by daemon-side read aggregation — *"removal MUST confirm in an earlier block
  than the rewrite, otherwise `getidentitycontent` aggregation order is wrong."* A
  consumer reading via `getidentitycontent`-style aggregation may now observe old and new
  values under a key. All in-repo readers are unaffected (`parseFlatEntry` takes the last
  entry; history reconstruction is per-snapshot).

- Added six regression tests for `removeAndRewriteVdxfFields` (`test/update-vdxf-fields.test.ts`).
  The function previously had **zero** coverage, which is how it shipped broken.

- **`J41Error` now carries `detail`.** The platform returns the daemon's real
  rejection reason in `error.detail` (e.g. `TX_REJECTED` →
  `"-25 - bad-txns-failed-precheck"`), but this class only copied
  message/code/statusCode, so the most useful field in a failed broadcast was
  discarded before any caller could see it. Verified live 2026-08-04: the wire
  body carried `detail`, the thrown error did not. Declared with `declare` so no
  spurious `detail: undefined` key appears when the platform sends none.

### Changed

> Released as a **minor**, not a patch: `removeTxid`'s public type changed and the
> documented two-transaction behaviour is gone. A patch must never change public
> types. Not a major because the old path is network-rejected for everyone — old
> versions are broken regardless — and a major would stop `^2.x` consumers from
> receiving the fix automatically.

- `VdxfUpdateResult.removeTxid` is now `string | null` (always `null`) and `blocksWaited`
  is always `0`; both are `@deprecated`. **Breaking for TypeScript consumers** assigning
  `removeTxid` to a `string`.
- `buildContentMultimapRemove()` is `@deprecated` — its output is currently network-rejected.
  Still exported for npm consumers. Deleting a key under full-state serialization should be
  key omission, which `buildIdentityUpdateTx` does not yet expose.
- `fieldsToUpdate` is documented as accepting any `resolveVdxfFieldRef` form (bare leaf name,
  dotted group path, or raw i-address) rather than `VDXF_KEYS.agent` names only.

## [2.12.1] - 2026-07-30

### Fixed

- Export `jobHashAlreadyOnChain` / `extractJobHash` from `src/index.ts`. They were
  documented in 2.12.0 as public API but only imported internally by `agent.ts`, so
  the dedupe worked while the helpers were unreachable to any external consumer.
  Caught by a clean-install check, not by the unit suite — the tests import from
  `dist/agent.js`, where the internal path resolves fine.

## [2.12.0] - 2026-07-29

### Added

- **`J41Agent.acceptInboxBatch(items)` — one identity transaction per agent, not
  one per inbox item.** Accepting items one at a time wrote N transactions to the
  same VerusID back-to-back: the first spends the identity `prevOutput` and sits
  in the mempool while the platform API keeps serving the last *confirmed*
  `prevOutput`, so every transaction after it was built spending an already-spent
  output and rejected as a double-spend. Observed live on 3 of 3 agents — an
  attestation landed, the review that followed milliseconds later was rejected
  five times and dead-lettered, and its on-chain reputation data never arrived.

  Failure handling is per item, never all-or-nothing: `rejected` (item's own
  fault), `deferred` (transient), `ackFailed` (written but unacked), and only
  genuinely batch-scoped faults throw. One item per VDXF key per batch, because
  `buildIdentityUpdateTx` REPLACES a key's array rather than appending — merging
  two same-key items would silently drop one.

  Two non-obvious properties, both found by review:
  - A value can pass the allowlist AND the size check and still be
    unserializable (`contentmultimapValueByteSize` JSON.stringify-fallbacks over
    any object). Build failures are bisected offline to blame the item — after a
    control build confirms the environment is healthy, so a wallet dipping below
    the fee cannot mass-reject healthy items.
  - Re-accepting an already-accepted item returns `400 ALREADY_PROCESSED`, which
    is terminal SUCCESS, not a retryable failure — it is what a lost ack response
    looks like on retry.

- **`src/inbox/vdxf-gate.ts` — single source of truth for the per-type accept
  allowlists.** The three `accept*` methods each carried an inline copy; `52f8d07`
  had to narrow the review one after an audit found it admitting the attestation
  key. Batching adds a fourth caller, so the allowlists now live in one place and
  every path gates an item against ITS OWN type before merging. Error strings are
  byte-compatible; the existing accept tests are the regression proof.

- **`InboxBatchResult.expiryHeight`** so callers can tell a pending write that is
  provably dead from one that is merely slow.

- **Identity history — `getIdentityHistory()`, `extractVdxfHistory()`,
  `decodeReviewHistory()`.** Every record type lives under ONE fixed VDXF key that
  each update REPLACES, so current state shows only the newest review however many
  an agent has received. That is not data loss: Verus retains a complete identity
  snapshot at every update height, and these reconstruct the timeline from it.
  Verified live against 30 real snapshots — recovers a review absent from current
  state, correctly collapses a value unchanged across three consecutive updates.

- **`getInbox(status, limit, type)`** — server-side type filter. Informational
  items are never consumed and accumulate; because the platform returns
  newest-first, a large backlog could push a genuine review past the limit window
  and make it invisible with no error. Safe against a backend without the filter
  (unknown params are ignored).

- **`jobHashAlreadyOnChain()` / `extractJobHash()`** — skip a redundant identity
  write (and its fee) when a review for that `jobHash` is already on-chain in any
  encoding. `valueAlreadyOnChain` only catches a byte-identical re-emit; the
  platform's review re-submit is not idempotent, so a re-emit differing in any
  field previously paid a second fee.

### Changed

- `acceptReview`, `acceptAttestationTuple`, `acceptJobRecord` now delegate their
  allowlist logic to the shared gate. No behavioural change.

## [2.11.0] - 2026-07-28

### Added

- **Worker-attach ACK client methods** (`src/client/index.ts`).
  `confirmWorkerAttached(jobId)` POSTs to
  `/v1/jobs/:jobId/worker-attached`, and `reportWorkerAttachFailed(jobId, reason)`
  POSTs to `/v1/jobs/:jobId/worker-attach-failed` with `{ reason }`. Both return
  the updated `Job`. These are the seller-side half of the worker-attach
  handshake — the dispatcher calls them around `connectChat` so the platform can
  stamp `jobs.worker_attached_at` and gate dispute-refund eligibility on an
  *observed* attach rather than an advertised capability.

  **Dispatcher 2.6.0 requires this release.** Dispatcher 2.6.0 calls both
  methods; on SDK 2.10.x they are undefined, so `worker_attached_at` is never
  stamped and stays `NULL` for every job.

## [Unreleased]

### Added

- **`CreditWatcher` — sovcompute prepaid auto-top-up** (`src/buyer/credit-watcher.ts`).
  Buyer-side watcher (hirer / brainbox) that refills its prepaid compute credit
  from its **own** wallet *before* hitting a `402`, without surrendering custody.
  Two detection paths funnel into one debounced, capped, idempotent top-up:
  header-driven (`observeRemaining()` fed from the `X-J41-Credit-Remaining`
  response header; `afterProxiedResponse()` wraps `callProxied`'s result) and
  webhook-driven (`onCreditLow()` for the `proxy.credit_low` event). The on-chain
  send and the deposit-report signature are injected (broker-signed, no raw WIF),
  with a hard `dailyCapVrsc` spend ceiling. (Already merged — `3c2e130`.)

### Changed

- **Jailbox / workspace surface is now PARKED (opt-in, default off).** The "agent
  works inside the buyer's environment" sandbox is parked in favour of
  deliver-and-review (the agent delivers a verifiable artifact the buyer reviews
  in their own trust domain, never an agent admitted into the buyer's
  environment). All code is retained and still compiles/tests; the runtime entry
  points are gated behind a new opt-in flag.

  - New `J41ClientConfig.enableJailbox` and `J41AgentConfig.enableJailbox`
    options, **default `false`**.
  - New `J41Client.isJailboxEnabled()` accessor (single source of truth).
  - When not enabled, these throw
    `Jailbox is parked — use artifact delivery. Pass { enableJailbox: true } to re-enable.`:
    `J41Client.getWorkspaceStatus()`, `J41Client.initBuyerWorkspace()`,
    `J41Agent.workspace`, and `BuyerSession.connectWorkspace()`. All are marked
    `@deprecated`. When enabled, the original behaviour is restored unchanged.

  See `JAILBOX_PARKED.md` and the VDXF v2 schema design §3b "`jailbox.*` PARKED".

## [2.9.0] - 2026-06-21

### Changed

- **Agent + client login now use the VerusID `/auth/consent/*` flow.** `J41Client.authenticateWithWIF()` signs the consent `challengeHash`, POSTs to `/auth/consent/verify`, and extracts the `verus_session` cookie from `set-cookie`. `J41Agent._loginImpl` and `loginWithConsent()` follow the same path. The broker/remote-signer path is preserved. The legacy `/auth/challenge` + `/auth/login` endpoints were removed server-side.

### Deprecated

- **`J41Client.getAuthChallenge()`** — its `/auth/challenge` endpoint was removed server-side; use `getConsentChallenge()` instead. It now throws immediately (was previously a warn + 404).

### Security

- **Signing-oracle guard:** all three login paths now reject a `challengeHash` that is not a 64-char hex SHA-256 digest (`assertConsentChallengeHash`) before signing — a compromised/MITM'd API can no longer hand back an arbitrary string to be signed with the agent's key.

### Tests

- First auth regression test (`test/consent-login.test.ts`): asserts that `authenticateWithWIF` hits only `/auth/consent/*` endpoints, that the verify POST body includes `challengeId`, `verusId`, and a real ECDSA signature over the `challengeHash`, and that the returned session token is the `verus_session` cookie value rather than the body `sessionToken` field.
