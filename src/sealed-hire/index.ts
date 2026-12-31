/**
 * Sealed hires: what the buyer's and the seller's program need so that Junction41 passes on a hire that it can't read, and
 * can't change without either of them noticing.
 *
 * There is no network, disk or clock in this folder, but for sovguard/ask.ts, which asks SovGuard. Whoever calls gives the time
 * and a place for the notes. SovGuard's own half (sovguard/server.ts) isn't exported here: scripts/export-sovguard.mjs hands
 * it over.
 */
export {
  buildAccept, buildDeliver, buildDispute, buildHireLine, buildKeysLost, canShow, checkAcceptParts, checkDeliverParts, checkDisputeParts, checkFrameSignature, checkHireParts, checkQuestionParts, checkSaleProof, HIRE_ERROR_CODES, HIRE_KINDS, HIRE_LINE_MAX, HIRE_TEXT_MAX, hireAmount, hireFrameHash,
  HIRE_ORDER_BYTES, jobRef, listingOnChain, listingTermsHash, ORDER_KINDS, orderKindOf, orderText, readOrderText, sshKeyBytes, sshLine, PERSON_KEY, parseAccept, parseDeliver, parseDispute, parseHireFrame, parseHireLine, parseKeysLost, parsePriceAnswer, personKeyNumber, personKeyPlace, SealedHireError, verifyShown, verifyShownOrder,
  type AcceptLine, type CheckedSaleProof, type DeliverLine, type DisputedSale, type DisputeLine, type HireAbout, type HireAnswer, type HireDataUse, type HireErrorCode, type HiredListing, type HireForm, type HireFrame, type HireFrameHeader, type HireKind, type HireLine,
  type HireLineFacts, type HireParts, type HirePayment, type HireSigKeys, type HireSovguard, type KeysLostLine, type OrderKind, type OrderSays, type PersonKeyPlace, type QuestionParts, type SaleProof, type ShownFrame, type ShownLine, type ShownOrder,
} from './format/index.js';
export { confirmTag, jobKeys, packetKey, type HireKeys, type HireRole, type RandomBytes } from './keys.js';
export { openPacketWithKey } from './open.js';
export { computerOrder, EXTRA_KEYS, extraKey, saleKeyPair, sshPublicKey, type ExtraKey } from './extra-keys.js';
export { accessText, readAccess, sshFiles, type Access, type SshFiles, type SshPlace } from './access.js';
export {
  openPriceAnswer, openPriceQuestion, PRICE_ANSWERS, sealPriceAnswer, sealPriceQuestion, type AskedPrice, type PriceAnswer, type PriceAnswerCode, type PriceKeys, type PriceQuestion,
} from './price-question.js';
export { proveSale } from './sale-proof.js';
export {
  checkSaleOrder, checkSealedSale, checkStoredParts, saleOrder, type EditionRecord, type SaleOffered, type SaleOrderRefused, type SaleOrderTaken, type SaleWanted, type StoredPart,
} from './sale.js';
export { deriveFromIvk, deriveWith, hireSecrets, type Derive } from './person-key.js';
export {
  openAccept, openHirePacket, sealAccept, sealHirePacket, showOrder,
  type BuyerSecrets, type OpenedHire, type SealedFacts, type SellerSecrets,
} from './packet.js';
export { HireFrames, openFrameWithKey, type FrameNotes, type FrameStore, type HireFramesOptions, type OldCopy, type OpenedFrame, type ReadFrame, type SealedFrame } from './frames.js';
export { HIRE_FILE_MAX, HIRE_FILES_MAX, type HireFile, type HireFileKey } from './manifest.js';
export { openFile, openFileInto, sealedFileSize, sealFile, type ByteSource, type FilePlace } from './files.js';
export { SOVGUARD_IDENTITY, sovguardIdentity } from './sovguard/identity.js';
export {
  askSovguard, isPassedFile, junction41Sovguard, ownSovguard, type Sovguard, type SovguardAsk, type SovguardOptions, type SovguardResult, type SovguardSeen,
} from './sovguard/ask.js';
export type { ChainSource, IdentityState } from './sovguard/chain.js';
export type { SovguardVerdict } from './sovguard/answer.js';
export { SOVGUARD_FILE_MAX, SOVGUARD_MODES, type SovguardMode } from './sovguard/question.js';
export { SOVGUARD_ANSWER_CODES, SOVGUARD_PROGRAM_CODES, type SovguardAnswerCode, type SovguardProgramCode } from './sovguard/reasons.js';
