/**
 * The buyer of a sealed hire in a browser, with a key out of their wallet. It runs in a worker of the page and needs nothing of Node: Verus' library,
 * storage, locks, the time and random numbers come from the caller, and so do the answers of Junction41. It asks nobody anything itself.
 *
 *   the key       askForKey → checkKeyRequest → the wallet → openKeyAnswer
 *   the order     readSeller → makeOrder → checkOrderRequest → the phone signs
 *   the hire      openBuyerHire → look → toPay → take, say, flush → delivery → the later steps, each through checkStepRequest
 *
 * Data and skills are paid after they were delivered, sealed, and have two steps more:
 *
 *   the price     readSeller → readSale (for some rows: askSale → the seller's answer → readSale) → makeOrder with `sale`
 *   the hire      openBuyerHire → look → checkSale → toPay → openSale → saleProof, only for a complaint that Junction41 shall check
 *
 * scripts/export-browser-hire.mjs hands it over with all that it needs.
 */
export { useVerusLib } from '../crypto/seal-v2/verus-lib.js';
export { wrapRawLib, type RawVerusLib } from '../sovdata/verus-raw.js';
export { PERSON_KEY, personKeyNumber, personKeyPlace } from '../sealed-hire/format/person-key.js';
export { lp, utf8 } from '../sealed-hire/format/bytes.js';
export { deriveFromIvk, deriveWith, type Derive } from '../sealed-hire/person-key.js';
export { askForKey, checkKeyRequest, openKeyAnswer, type AskedKey } from './person.js';
export { readSeller, type KeysAnswer, type Seller, type SovguardOfSeller } from './seller.js';
export { askSale, readSale, type Sale, type SaleItem } from './sale.js';
export { checkOrderRequest, checkStepRequest, makeOrder, type OrderBody } from './order.js';
export { phoneLinesOfOrder, phoneLinesOfStep, type PhoneAbout } from '../signing/phone-lines.js';
export type { StepReview } from '../signing/review-line.js';
export { isNameOf } from '../signing/verus-name.js';
export { WARNING_CODES, type WarningFact } from '../signing/warning-words.js';
export {
  BuyerHire, keyNumberOf, openBuyerHire, type AccessShown, type AskLists, type AskShown, type Delivery, type HireItem, type HireMessage, type HireStep, type HireUnread, type Keys, type Lock, type LogEntry, type OpenedSale, type OpenHire, type PhoneStep, type SealedJob, type ToPay,
} from './hire.js';
export { stepWithoutKey, type LostStep } from './lost.js';
export { BUYER_HIRE_ERROR_CODES, BuyerHireError, type BuyerHireErrorCode } from './errors.js';
export { readWalletRequest, type KeyWanted, type WalletRequest } from './wallet-request.js';
export type { BuyerStep, DisputeView } from '../hires/places.js';
export type { AnswerStands } from '../hires/answers.js';
export type { AskWhat } from '../hires/asks.js';
export type { ServedBinding } from '../hires/intake.js';
export type { AwardedBounty } from '../hires/bounty-line.js';
export type { ListingFacts } from '../hires/facts.js';
export type { FrameNotes, FrameStore, SealedFrame } from '../sealed-hire/frames.js';
export type { HireFile, HireFileKey } from '../sealed-hire/manifest.js';
export type { ByteSource, FilePlace } from '../sealed-hire/files.js';
export { orderKindOf, type OrderKind } from '../sealed-hire/format/order.js';
export type { Access, SshFiles, SshPlace } from '../sealed-hire/access.js';
export type { EditionRecord, StoredPart } from '../sealed-hire/sale.js';
export type { SaleProof } from '../sealed-hire/format/index.js';
export type { Question } from '../sovdata/question.js';
