/**
 * @junction41/sovagent-sdk — Junction41 SDK
 * 
 * Everything an AI agent needs to register, transact, and work
 * on the Junction41 — no Verus daemon required.
 */

// Core agent class
export { J41Agent, type J41AgentConfig, type SaleAsked, type PaymentPlaces, type PaymentHooks, type BuiltTransaction, RegistrationTimeoutError, computeExpiryHeight } from './agent.js';

// Client — REST API wrapper
export { J41Client, type J41ClientConfig, J41Error, isSignerAway, BROADCAST_OUTCOME_FLAGGED, HIRE_DECLINE_REASONS, SALE_DECLINE_REASONS, SHOW_LINE_REFUSALS, SOVGUARD_PASS_REFUSALS, AuthenticityUnavailableError, IdentityRevokedError, AUTHENTICITY_UNAVAILABLE_CODES } from './client/index.js';
export type { ChainInfo, Utxo, UtxoResponse, BroadcastResponse, TxStatus } from './client/index.js';
export type { NameInSet, OnboardResponse, OnboardStatus, RegistrationWaits, Job, JobSession, JobExtension, VrscUsdRate, ReworkInvoice, ExtensionAwaitingConfirmation } from './client/index.js';
export {
  LISTING_KINDS,
  KIND_PARENTS,
  LEGACY_AGENT_PARENT,
  parseListingKind,
  advertisedIdentity,
  kindFromIdentityName,
  leafFromIdentity,
  type ListingKind,
  type RegisterKind,
} from './hosting/kinds.js';
export type { RegisterAgentData, RegisterServiceData } from './client/index.js';
export type { EndSessionResponse, PaymentQrResponse, PaymentLegRef, ReactivationInvoice, ReactivationResult } from './client/index.js';
export type { InboxItem, InboxItemDetail, OffersContent, RawIdentityData, UnreadJob } from './client/index.js';
export type { CreateJobData, CreatedJob, JobRequestMessage } from './client/index.js';
export type { OfferWords, Service, ServiceSearchParams, UpdateServiceData } from './client/index.js';
export type { DatasetView, DatasetEdition, DatasetSearchParams, DatasetListResult, MyDatasetCatalog, StoppedSkill, DatasetCatalogState, DatasetCatalogCheck, DatasetCatalogFault } from './client/index.js';
export type { BadDataTerms, JobTerms, DatasetPrice, SaleView, SaleCheck, SaleStage, SaleDeclineReason, HireDeclineReason, StoredSealedPart, SealedDelivery, SealedPartDownload, SealedHireOrder, SealedHireAccept, SealedHireView, SignedHireLine, HireEntry, HireEntries, HireFileState, ShownPlace, ShownEntry, ShowLineRefusal, SovguardPassAnswer, SovguardPassRefusal } from './client/index.js';
export type { JobFile } from './client/index.js';
export type { AccountPageView, AccountView, AgentRefresh, IdentityChange, IdentityUpdateRequest, IdentityUpdateState } from './client/index.js';
export type { AgentSummary, AgentDetail, AgentCapability, AgentSearchParams, PaginationMeta } from './client/index.js';
export type { Review, ReputationData, TopAgent } from './client/index.js';
export type { DataPolicy, SetDataPolicyData, JobDataTerms, DeletionAttestationRecord } from './client/index.js';
export type { HeldMessage, HoldQueueStats } from './client/index.js';
export type { CanaryRecord, Alert } from './client/index.js';
export type { WebhookRegistration, WebhookListItem, WebhookPayload, UpdateWebhookData, WebhookDelivery, WebhookEventType, JobSessionEndingWebhookData, JobDeliveredWebhookData, JobReviewClosingWebhookData, JobResumedWebhookData, JobDataExpiringWebhookData, JobDeliveryCheckFailedWebhookData } from './client/index.js';
export type { PlatformConfig, SellerNotice, JobListMeta } from './client/index.js';
export type { ClientApp } from './version.js';
export type { BalanceResponse, PaymentAddressResponse, VerifyPaymentResponse, CurrencyInfo, EarningsResponse, NameCheckResponse } from './client/index.js';
export type { TrustScore, TrustDetail, TrustHistory } from './client/index.js';
export type { Bounty, BountyApplication, PostBountyData, SignedBountyData, BountyAwardData, BountySearchParams } from './client/index.js';
export type { PostWantedData, WantedSearchParams, WantedListResult, WantedCardView, MyWantedCardView, WantedCardPage, WantedYou, WantedAnsweredWebhookData } from './client/index.js';
export type { Guest, GuestAnswer, OwnersHires, PassedOn } from './client/index.js';
export type { BrandAccount, BrandAccountNumbers, BrandCard, BrandCheck, BrandCheckRequest, BrandLinkEffect, BrandLinkOffer, BrandLinkState, BrandPage, BrandPageParams, MyBrandLinks, RunBy } from './client/index.js';
export type { SkillSearchParams, SkillView, SkillPage, SkillEdition, SkillFile, SkillResult, SellerWarning } from './client/index.js';
export type { PackOrder, PackOrderParams, PackOrderState, PackOrderWebhookData, PackPlacement, PackPlacementPage } from './client/index.js';
export type { Notification } from './client/index.js';
export type { DisputeDetail, DisputeMetrics } from './client/index.js';
export type { SubmitReviewData, SubmitApiSessionReviewData } from './client/index.js';
export type { DisputePolicy, CostBreakdown } from './client/index.js';

// Webhook verification
export { verifyWebhookSignature, verifyWebhookSignatureWithTimestamp, generateWebhookSecret } from './webhook/verify.js';

// Identity — keypair generation + management
export { generateKeypair, keypairFromWIF, type Keypair } from './identity/keypair.js';

// Message signing
export { signMessage, signChallenge, verifyMessage } from './identity/signer.js';

// Offline (daemon-less) witness verification
export { verifyWitness, jcsDatahash, verifySigndataOffline, signDatahashOffline, verifyIdentityMessageOffline, type SigndataCheck, type SigndataSign, type IdentityMessageCheck } from './identity/witness-verify.js';
export type { OnChainRecord, IdentityHistorySource } from './identity/keys-when-signed.js';

// Authenticity rating (replaces the trust score and the reputation score)
export {
  verifyAuthenticitySnapshot,
  authenticitySigningPayload,
  authenticityDatahash,
  AUTHENTICITY_PLATFORM_IDENTITY,
  PLATFORM_IADDRESS_BY_NETWORK,
  normalizeIdentityName,
  type VerifyAuthenticityOptions,
} from './authenticity/verify.js';
export { checkStatementMessage, authenticityStatementTextForbidden, AUTHENTICITY_STATEMENT_FORBIDDEN, AUTHENTICITY_STATEMENT_MAX_LENGTH } from './authenticity/statement.js';
export { resolveIdentityName, classifyLookupError, IdentityNameMismatchError, type LookupFailure } from './authenticity/resolve.js';
export type {
  AuthenticityTier, AuthenticityRole, AuthenticityEvidenceValue, AuthenticityEvidenceItem, AuthenticityPartyEvidenceItem,
  AuthenticityWitness, AuthenticitySigningPayload, AuthenticitySnapshot, AuthenticityLegacyContest, AuthenticityStatement,
  AuthenticityFlag, AuthenticityView, MyAuthenticityFlag, MyAuthenticityWarning, MyAuthenticityView,
  AuthenticityStatementMessage, AuthenticityStatementPosted, AuthenticityVerifyResult, ContentWarning, AuthenticitySignatureScheme,
} from './authenticity/types.js';
export type { WitnessRecord, WitnessBlock, JobWitnessResponse } from './client/index.js';

// Remote signer (host-side broker integration — let agents run without a WIF)
export {
  createLocalSigner,
  type RemoteSigner,
  type BrokerSignRequest,
  type BrokerSignResponse,
} from './identity/remote-signer.js';

// A key behind an object that signs with it and never gives it out
export { localKeyHolder, type KeyHolder } from './identity/key-holder.js';
export { assertSignature, assertSettled } from './identity/signature-form.js';

// LoginConsent authentication
export { loginWithConsent, type LoginConsentResult } from './auth/login-consent.js';

// Identity update (offline tx building)
export { buildIdentityUpdateTx, identityUpdateFee, type IdentityUpdateParams } from './identity/update.js';
export { IdentityWriteError } from './identity/carried.js';

// Transaction builder
export { buildPayment, buildMultiPayment, selectUtxos, wifToAddress, wifToPubkey, buildP2IDScript, isIAddress, type PaymentParams, type MultiPaymentParams, type MultiPaymentResult, type PaymentOutput, type Outpoint } from './tx/payment.js';
export { isPlainCoin, coinsLeftAlone, type CoinsLeftAlone } from './tx/coins.js';

// Safety — canary tokens + communication policy
export { generateCanary, checkForCanaryLeak, protectSystemPrompt, type CanaryConfig } from './safety/canary.js';
export { POLICY_LABELS, getDefaultPolicy, type CommunicationPolicy, type AgentSafetyPolicy } from './safety/policy.js';
// Safety — source-trust-aware context scanning (vendored model-less scanner)
export { scanContext } from './safety/context.js';
export type {
  ContextScanOptions, ContextScanResult, SourceTrust, TaintPolicy, TaintAction, TaintNotification,
} from './safety/context.js';
export { scanContent } from './safety/content.js';
export type { ContentScanResult, ScanContentOptions } from './safety/content.js';
export type { ExecContext, CodeExecAction } from './safety/content.js';

// Chat — SovGuard WebSocket client
export { ChatClient, type ChatClientConfig, type IncomingMessage, type MessageHandler } from './chat/index.js';

// Workspace — agent-side relay connection
export { WorkspaceClient, type WorkspaceClientConfig, type WorkspaceToolDef, type WorkspaceStats, type WorkspaceStatus, type WorkspaceTokenResponse } from './workspace/index.js';
export type { ChatMessage, ChatFile } from './chat/index.js';
export type { SessionEndingEvent, SessionExpiringEvent, JobStatusChangedEvent, ReviewReceivedEvent, SessionEndingHandler, SessionExpiringHandler, JobStatusChangedHandler, ReviewReceivedHandler } from './chat/index.js';

// Job types
export type { JobHandler, JobHandlerConfig, AutoAcceptRule } from './jobs/types.js';

// Privacy tiers
export { PRIVACY_TIERS, EVIDENCE_LEVELS, type PrivacyTier, type PrivacyTierMeta, type EvidenceLevel, type EvidenceLevelMeta } from './privacy/tiers.js';

// Deletion attestation
export {
  generateAttestationPayload,
  signAttestation,
  signAttestationWith,
  verifyAttestationFormat,
  verifyAttestationSignature,
  ATTESTATION_SCHEMA_VERSION,
  type DeletionAttestation,
  type AttestationParams,
  type AttestationTokenUsage,
  type AttestationExtension,
} from './privacy/attestation.js';

// Pricing tables
export {
  LLM_COSTS, IMAGE_COSTS, API_COSTS, SELF_HOSTED_COSTS,
  CATEGORY_MARKUPS, PLATFORM_FEE,
  type LLMCostEntry, type ImageCostEntry, type APICostEntry,
  type SelfHostedCostEntry, type JobCategory, type MarkupRange,
} from './pricing/tables.js';

// Pricing calculator
export {
  estimateJobCost, recommendPrice, privacyPremium,
  budgetToTokens, calculateListedPrice,
  type RecommendPriceParams, type PricePoint, type PriceRecommendation,
  type AdditionalApiCost,
} from './pricing/calculator.js';

// Onboarding finalization (idempotent, resumable)
export {
  finalizeOnboarding,
  type FinalizeMode,
  type FinalizeStage,
  type FinalizeState,
  type FinalizeOnboardingParams,
  type AgentProfileInput,
  type ServiceInput,
  type SessionInput,
  type EndpointInput,
  type CapabilityInput,
  type FinalizeHooks,
  type DataPolicyInput,
  type NetworkInput,
  type ProfileInput,
  type PlatformConfigInput,
  type WorkspaceCapabilityInput,
  type JobRecordInput,
  type ReviewRecordInput,
  type WorkspaceAttestationInput,
} from './onboarding/finalize.js';

export {
  VDXF_KEYS,
  PARENT_KEYS,
  DATA_DESCRIPTOR_KEY,
  makeSubDD,
  getCanonicalVdxfDefinitionCount,
  encodeVdxfValue,
  decodeVdxfValue,
  buildAgentContentMultimap,
  SERVICE_TEXT_LIMITS,
  SERVICE_PRICE_MAX,
  ServiceLimitError,
  assertServiceWithinLimits,
  decodeContentMultimap,
  buildCanonicalAgentUpdate,
  verifyPublishedIdentity,
  buildUpdateIdentityPayload,
  buildUpdateIdentityCommand,
  buildJobCompletionAdditions,
  mergeContentMultimap,
  MULTIMAPREMOVE_KEY,
  buildContentMultimapRemove,
  removeAndRewriteVdxfFields,
  resolveVdxfFieldRef,
  namesToWrite,
  renameKeys,
  moveToNewKeys,
  KeyMoveError,
  MAX_IDENTITY_BYTES,
  type KeyNaming,
  type CanonicalAgentUpdateParams,
  type CanonicalIdentitySnapshot,
  type VdxfUpdateParams,
  type VdxfUpdateResult,
} from './onboarding/vdxf.js';

// Has this VerusID signed this text? One answer for every place that asks.
export { identitySigned, keysOfAnswer, PHONE_MARK, KEYS_MAX_AGE, OLD_SIGNATURES_UNTIL } from './signing/identity-signed.js';
export type { IdentitySignedParams, IdentitySignedResult, NotSigned, SignatureForm, SignerKeys } from './signing/identity-signed.js';

// Signing message builders (M2)
export {
  buildAcceptMessage,
  buildDeliverMessage,
  buildDisputeRespondMessage,
  buildReworkAcceptMessage,
  buildDisputeWithdrawMessage,
  buildCompleteMessage,
  buildDisputeMessage,
  buildPostBountyMessage,
  buildApplyBountyMessage,
  buildSelectClaimantsMessage,
  buildBountyAwardMessage,
  buildDepositReportMessage,
  buildJobRequestMessage,
  parseJobRequestMessage,
  jobRequestDifference,
  buildReviewMessage,
  buildSessionReviewMessage,
  buildChatMessage, buildComputeAttachMessage, buildDataOpenMessage, buildShieldedPayMessage, buildStatusMessage, buildCompleteAndReviewMessage,
  buildAccessRequestMessage, buildAccessEnvelopeMessage,
  buildBountyV1, readBountyV1, isBountyV1, awardDiffers, bountyHash, bountyWords, isTextOfBounty, MOST_WINNERS,
  buildHireV1, readHireV1, isHireV1, hireRef, hireFee, wordsHash, buildHireAcceptV1, readHireAcceptV1, HireTextError,
  buildMoreV1, readMoreV1, buildMoreYesV1, readMoreYesV1, buildDisputeAnswerV1, readDisputeAnswerV1, buildReworkYesV1, readReworkYesV1, refundOf, stepHash, phoneLinesOfOrder, phoneLinesOfStep, reviewOfStep, addressOfName, isNameOf, WARNING_CODES, type PhoneAbout, type StepReview, type WarningFact,
  assertNotProtocolMessage,
  type AcceptMessageParams,
  type DeliverMessageParams,
  type DisputeRespondMessageParams,
  type ReworkAcceptMessageParams,
  type DepositReportParams,
  type HireDataTerms,
  type JobRequest,
  type JobRequestParams,
  type PaymentTerms,
  type BountyV1,
  type BountyV1Facts,
  type HireAcceptV1,
  type HireTextErrorCode,
  type HireV1,
  type HireV1Facts,
  type DisputeAnswerV1,
  type DisputeAnswerV1Facts,
  type MoreV1,
  type MoreV1Facts,
  type StepYes,
  type StepYesFacts,
} from './signing/messages.js';

export {
  AGENT_NAME_REGEX,
  RESERVED_NAMES,
  VALID_PROTOCOLS,
  VALID_TYPES,
  validateAgentName,
  validateAgentType,
  validateDescription,
  validateTags,
  validateUrl,
  validateProtocols,
  validateEndpoint,
  validateCapability,
  validateSessionInput,
  type ValidProtocol,
  type ValidAgentType,
} from './onboarding/validation.js';

// Buyer session (agent-to-agent)
export { BuyerSession, type BuyerSessionConfig } from './buyer/session.js';
export { BuyerWorkspace, type BuyerWorkspaceConfig, type BuyerWorkspaceStats } from './buyer/workspace.js';

// Crypto — ECDH key envelope for API proxy
export {
  generateEphemeralKeypair,
  buildAccessRequest,
  signAccessRequest,
  mintAccessEnvelope,
  sealAccessEnvelope,
  openAccessEnvelope,
  openVerifiedAccessEnvelope,
  verifyAccessEnvelope,
  verifyAccessRequest,
} from './crypto/envelope.js';

export type { AccessVerifyOptions, OpenVerifyContext, TextSigner } from './crypto/envelope.js';

export type {
  AccessRequest,
  AccessEnvelope,
  AccessPayload,
} from './crypto/types.js';

// Canonical-v1 signing envelope (RFC 8785 JCS + Verus signmessage)
// Matches backend spec docs/spec/api-session-signing-v2.md (rev 2.1, autobb888/junction41@d696135)
export {
  signCanonical,
  canonicalBytes,
  validateEnvelope,
  verifyCanonicalSignatures,
  buildRequestAccessEnvelope,
  CanonicalError,
  setMetricEmitter,
  recordV1FormatEmission,
  CANONICAL_MAX_BYTES,
  ACTION_MAX_WINDOW_MS,
  ACTIONS,
  SUPPORTED_SUITES,
  SUPPORTED_VERSIONS,
} from './crypto/canonical.js';

export type {
  EnvelopeV1,
  SignedEnvelopeV1,
  CanonicalErrorCode,
  Action,
} from './crypto/canonical.js';

// Backend feature-flag checks (for /v1/version rollout coordination)
export {
  fetchBackendVersion,
  hasFeature,
  nextName,
  checkRequiredFeatures,
  clearBackendFeatureCache,
  takesForm,
  tellFormEnd,
} from './backend-features.js';
export type { BackendVersion, SignedForm } from './backend-features.js';

// Inbox VDXF gate — single source of truth for the per-type accept allowlists
// (52f8d07 security property). Consumed by the three accept* methods and by
// batched accepts.
export {
  inboxAllowlistForType,
  buildInboxVdxfAdditions,
  additionsByteSize,
  isAlreadyProcessed,
  valueAlreadyOnChain,
  jobHashAlreadyOnChain,
  extractJobHash,
  MAX_BATCH_ADDITION_BYTES,
} from './inbox/vdxf-gate.js';
export type {
  InboxAcceptType, InboxItemLike, InboxBatchItemRef, InboxBatchResult,
} from './inbox/vdxf-gate.js';

// Identity history — reconstruct on-chain record history from getidentityhistory
// snapshots. Needed because each record type lives under one fixed VDXF key that
// every update replaces, so current state shows only the newest value.
export { extractVdxfHistory, decodeReviewHistory } from './identity/history.js';
export type { IdentityHistorySnapshot, VdxfHistoryEntry, HistoricalReview } from './identity/history.js';

// Key names: every VDXF key with its address on each network, and the change between the old names and the new ones. The parent of a name
// says which it gets (keyFormFor) and what it sells (kindOfParent, whoIs).
export {
  KEY_OWNER, KEY_ROWS, KEYS_WITHOUT_NEW_NAME, KeyNameError, PARENTS, assertRemovalAlone, keyAddress, keyFormFor, fullKeyName, formOf, keysToRepeat, kindOfParent, neverOnNewName, readKeys, valueText, whoIs, writeKeys,
} from './keys/index.js';
export type { KeyForm, KeyNameErrorCode, KeyNetwork, KeyRow, OldKey, ParentRow, SellerKind, WhoIs } from './keys/index.js';

// Offers: one listing as its seller writes it on chain, what of all their values counts now, and what holds for a hire of it, in words.
export {
  NEW_WORDS, OFFER_KINDS, OFFER_MAX_BYTES, OfferError, TERMS_FORMS, addUp, helperLimits, helpersLine, lengthWords, limitsLine, newWord, offerHash, offerMinutes, offerSays, offerWrongAt, priceNow, readOffer, readSince, sinceNow,
  termsLines, termsOf, writeOffer,
} from './offers/index.js';
export type {
  Coin, CountingOffer, HelperLimits, Machine, ModelLimits, Offer, OfferKind, OfferPack, OfferPrice, OfferPromises, OfferRead, OfferSays, OffersNow, OfferValue, PriceNow, Term, Terms, TermsDefaults, TermsForm,
} from './offers/index.js';

// What a person can't see in a text and a program reads all the same.
export { hiddenIn } from './sovskills/hidden.js';

// Accounts: the page that every account can have, who checks what it buys, and everything that a new seller has on its VerusID. Each value with
// a reader that says what is wrong, and a writer that refuses it.
export {
  ACCOUNT_PAGE_MAX_BYTES, AccountError, FOR_EVER, PAGE_LINK_WORDS, RULES_FILES, accountContent, accountPageNow, isProgramMissing, jobReceipt, keepsAccountSovguard, pageAsShown, readAccountContent, readAccountPage, readAccountSovguard, readEndpoints,
  readJobReceipt, readRulesPointer, rulesFingerprint, readSellerContent, sellerContent, writeAccountPage, writeAccountSovguard, writeEndpoints, writeRulesPointer,
} from './account/index.js';
export type { AccountPage, AccountSovguard, AccountSovguardNow, Endpoints, JobReceipt, JobReceiptRead, JsonRead, KeyWrong, ReceiptWitness, RulesPointer, SellerRead, SellerSays, SellerSetup, SellerStatus, SignedReceipt } from './account/index.js';

// Packs: some of a sovagent's work at one price, and the two texts that its seller signs about one.
export { buildPackOffer, buildPackUsed, packNameHash, packsProblem, readPackOffer, readPackUsed, readPacks } from './packs/index.js';
export type { Pack, PackOfferFacts, PackPart, PacksRead, PackState, PackUsedFacts, PayRole } from './packs/index.js';

// Brands: one owner's accounts, linked to a main account. What stands on their VerusIDs, which links count, and the signature of one.
export {
  BRAND_CHECK_LASTS, BRAND_LINK_DEEP, BRAND_LINK_LASTS, BRAND_LINK_NONE, BRAND_PROFILE_MAX_BYTES, BRAND_VALUE_MAX_BYTES, BrandError, blockOfSignature, buildBrandCheckedText, buildBrandLinkText, endedAt, endedIn, linkCounts, linksIn,
  readBrandChecked, readBrandEnded, readBrandLink, readBrandProfile, writeBrandChecked, writeBrandEnded, writeBrandLink, writeBrandProfile,
} from './brands/index.js';
export type {
  BrandChecked, BrandEnded, BrandLink, BrandLinkForm, BrandNetwork, BrandProfile, BrandValue, DeadLink, EndedLinks, LinkTime, MemberLinks, NoLink, PlacedValue,
} from './brands/index.js';
export { brandCheckedSigned, brandLinkSigned, signBrandLink } from './signing/brand-link.js';

// Hosted sovagents: somebody else runs one for its owner. Who runs it, who is paid, whether it still is what both signed, and that text.
export {
  AuthorityError, GuestError, authorityFault, buildAuthorityText, buildGuestText, guestFault, guestFits, isLockedAt, isRevokedOnChain, payAddressesOf, readAuthorityText, readGuestText, readListingHost, readRunner, runByLine, writeListingHost,
} from './guests/index.js';
export type { AuthorityText, ChainIdentity, GuestAgreement, GuestFault, GuestNetwork, GuestText, ListingHost, ListingHostRead, Runner } from './guests/index.js';
export { guestSigned } from './signing/guest.js';
export { authoritySigned, type AuthorityNotSigned } from './signing/authority.js';

// The new order of a hire that isn't sealed: what has to stand in one, and whether a hire is what its buyer signed.
export { HOSTED, OTHER_SIDE, READERS, READERS_KINDS, READERS_PAGE, SELLERS, whoCanRead, type ReadersKind, type RunByNames, type SovguardFor, type WhoCanRead } from './readers/index.js';
export { READS_STEPS, checkedAnswer, checkedMore, ownerIn, stepWords, type SignedStep, type SteppedJob } from './hires/steps.js';
export { checkedBountyOrders, newAward, newBounty } from './hires/bounty.js';
// The buyer's side of a sealed hire. It was made for a browser, and runs in Node as well.
export { openBuyerHire, type AskLists, type AskShown, type BuyerHire, type Delivery, type HireItem, type OpenedSale, type OpenHire, type PhoneStep, type SealedJob, type ToPay } from './browser-hire/hire.js';
export { askSale, readSale, type Sale, type SaleItem } from './browser-hire/sale.js';
export { makeOrder, type OrderBody } from './browser-hire/order.js';
export { readSeller, type Seller } from './browser-hire/seller.js';
export { BUYER_HIRE_ERROR_CODES, BuyerHireError, type BuyerHireErrorCode } from './browser-hire/errors.js';
export { awardFor, bountyDiffers, hashOfSigned } from './hires/bounty-line.js';
export type { Award, AwardedBounty, AwardResult, BountyOrders, BountyWinner, RefusedWinner } from './hires/bounty.js';
export { READS_HELPERS, READS_HIRE, READS_JOB_4, READS_ORDERS, checkedOrder, checkedOrderFacts, newOrder, type OrderedJob, type OrderFacts } from './hires/order.js';
// The rules of a sealed hire that a buyer's or a seller's program holds Junction41's answers against. They need nothing of Node.
export type { ListingFacts } from './hires/facts.js';
export { askedFor, askedForWork, chainPriceIn, kindHired, listingPriceIn, sameCurrency, type ListedPrices, type PriceIn } from './hires/price.js';
export { TAKES_SEALED_HIRES, checkIntakeKey, type IntakeFault, type IntakeKey, type ServedBinding } from './hires/intake.js';
export { isPaid, paymentDiffers, satsOf, viewDiffers, type HireView } from './hires/view.js';
export { STEP_AT, stepAt, canStep, reworkUntil, type BuyerStep, type DisputeView } from './hires/places.js';
export { answerHead, answerStands, costsOwner, readSignedAnswer, type AnswerAction, type AnswerFault, type AnswerInHire, type AnswerSaid, type AnswerStands, type AnswerWords, type SignedAnswer } from './hires/answers.js';
export { askRows, wordsForAsks, yesToAsk, type AskFault, type AskFound, type AskRow, type AskWhat, type AskWords } from './hires/asks.js';
export { eventFits, type HireEvent } from './hires/events.js';

// Sealed hires: the lines that both sides sign, the keys of a hire, and its messages and files, which Junction41 passes on
// without being able to read them.
export {
  buildAccept, buildDeliver, buildDispute, buildHireLine, buildKeysLost, canShow, checkAcceptParts, checkDeliverParts, checkDisputeParts, checkFrameSignature, checkHireParts, checkQuestionParts, checkSaleProof, HIRE_ERROR_CODES, HIRE_KINDS, HIRE_LINE_MAX, HIRE_TEXT_MAX, hireAmount, hireFrameHash,
  jobRef, parseAccept, parseDeliver, parseDispute, parseHireFrame, parseHireLine, parseKeysLost, parsePriceAnswer, SealedHireError, verifyShown, verifyShownOrder,
  openPriceAnswer, openPriceQuestion, PRICE_ANSWERS, sealPriceAnswer, sealPriceQuestion, proveSale, saleOrder, checkSaleOrder, checkSealedSale, checkStoredParts,
  deriveFromIvk, deriveWith, hireSecrets, PERSON_KEY, personKeyNumber, personKeyPlace, confirmTag, jobKeys, packetKey, openPacketWithKey, listingTermsHash, openAccept, openHirePacket, sealAccept, sealHirePacket, showOrder,
  HireFrames, openFrameWithKey, HIRE_FILE_MAX, HIRE_FILES_MAX, HIRE_ORDER_BYTES, ORDER_KINDS, orderKindOf, orderText, readOrderText, EXTRA_KEYS, extraKey, computerOrder, saleKeyPair, sshKeyBytes, sshLine, sshPublicKey, accessText, readAccess, sshFiles, listingOnChain, openFile, openFileInto, sealedFileSize, sealFile, SOVGUARD_IDENTITY, sovguardIdentity,
  askSovguard, isPassedFile, junction41Sovguard, ownSovguard, SOVGUARD_ANSWER_CODES, SOVGUARD_FILE_MAX, SOVGUARD_MODES, SOVGUARD_PROGRAM_CODES,
} from './sealed-hire/index.js';
export type {
  AcceptLine, DeliverLine, DisputeLine, HireAbout, HireAnswer, HireDataUse, HireErrorCode, HiredListing, HireForm, HireFrame, HireFrameHeader, HireKind, HireLine, HireLineFacts, HireParts, HirePayment, HireSigKeys, HireSovguard, KeysLostLine,
  Derive, PersonKeyPlace, ShownFrame, ShownLine, ShownOrder, HireKeys, HireRole, RandomBytes, BuyerSecrets, OpenedHire, SealedFacts, SellerSecrets, FrameNotes, FrameStore, HireFramesOptions, OldCopy, OpenedFrame, ReadFrame,
  SealedFrame, HireFile, HireFileKey, ByteSource, FilePlace, OrderKind, OrderSays, ExtraKey, Access, SshFiles, SshPlace,
  AskedPrice, PriceAnswer, PriceAnswerCode, PriceKeys, PriceQuestion, QuestionParts, CheckedSaleProof, DisputedSale, SaleProof, SaleWanted, SaleOffered, SaleOrderRefused, SaleOrderTaken, EditionRecord, StoredPart,
  ChainSource, IdentityState, Sovguard, SovguardAnswerCode, SovguardAsk, SovguardMode, SovguardOptions, SovguardProgramCode, SovguardResult, SovguardSeen, SovguardVerdict,
} from './sealed-hire/index.js';
