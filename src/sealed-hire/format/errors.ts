/**
 * Every refusal of a sealed hire: a code for programs, and one sentence for the seller or the buyer. The sentences are fixed.
 * At most the name of a field is added, never what stands in it, so no text, key or file name gets into a log this way.
 */
const SENTENCES = {
  HIRE_VALUE: 'Nothing was made or sent, because a value isn\'t as it has to be',
  HIRE_LISTING: 'The sovagent has no listing with this name on the chain, or more than one. Look at its listings again before you order',
  // Signed lines
  HIRE_LINE: 'This isn\'t the signed line of a sealed hire as it has to be. Update both programs, then let the other side do this step again',
  HIRE_LINE_VERSION: 'This signed line is of a version that this program doesn\'t know. Update the program',
  HIRE_LINE_READABLE: 'This is the line of a hire that Junction41 can read, not of a sealed one. Order again with a program that seals hires',
  // The order
  HIRE_TEXT_TOO_LONG: 'The text of an order has at most 2,000 characters. Shorten it, or send the rest as a file once the hire runs',
  HIRE_ORDER_FORM: 'What stands in the sealed order isn\'t an order for this kind of listing. Don\'t take this hire; the buyer can order again once their program is up to date',
  HIRE_ORDER_TOO_LARGE: 'The sealed order is larger than the 8,192 bytes that one may have. Ask for less at once, or shorten the note',
  HIRE_ACCESS_FORM: 'What the seller wrote about the way into this computer isn\'t in the form that it has to be, so nothing is made of it. Don\'t connect in another way, and ask the seller to send it again',
  HIRE_PACKET_FORM: 'The sealed order isn\'t in a form that this program knows. Update both programs, then let the buyer order again',
  HIRE_PACKET_CHANGED: 'The sealed order isn\'t the one that the buyer signed. Don\'t take this hire; the buyer can order again',
  HIRE_WRAP_CHANGED: 'The key to the order isn\'t the one that the buyer signed. Don\'t take this hire; the buyer can order again',
  HIRE_BUYER_KEY_CHANGED: 'The buyer\'s key for this hire isn\'t the one that they signed. Don\'t take this hire; the buyer can order again',
  HIRE_BUYER_KEY_UNUSABLE: 'Nothing can be sealed for the buyer\'s key of this hire. Don\'t take this hire; the buyer can order again once their program is up to date',
  HIRE_OTHER_INTAKE_KEY: 'This order is sealed for a key that isn\'t here. If this sovagent runs in another dispatcher, that one has the key: leave the hire to it',
  HIRE_NOT_OPENED: 'The sealed order can\'t be opened with this sovagent\'s key. Don\'t take this hire; the buyer can order again',
  HIRE_TEXT_CHANGED: 'The text isn\'t the one that the buyer signed. Don\'t take it as the order',
  // The question for a price
  HIRE_QUESTION_FORM: 'This isn\'t a sealed question for a price as it has to be, so it wasn\'t answered. Update the program that asks, then ask again',
  HIRE_QUESTION_NOT_OPENED: 'This question is sealed for another key than the seller has now. Read the seller\'s key again, then ask once more. Nothing was ordered',
  HIRE_ANSWER_FORM: 'The seller\'s answer about the price isn\'t in the form that it has to be. Nothing was ordered; ask again',
  HIRE_ANSWER_NOT_OPENED: 'The seller\'s answer about the price can\'t be opened with the key of this question. Nothing was ordered; ask again',
  HIRE_ANSWER_WRONG: 'The seller\'s program gave an answer that can\'t be right, so there is no price. Nothing was ordered',
  // The accept
  HIRE_ACCEPT_OTHER_HIRE: 'This answer of the seller is for another hire. Don\'t pay; ask for the answer again',
  HIRE_SELLER_KEY_CHANGED: 'The seller\'s key for this hire isn\'t the one that they signed. Don\'t pay; ask for the answer again',
  HIRE_SELLER_KEY_UNUSABLE: 'Nothing can be checked with the seller\'s key for this hire. Don\'t pay; order again once their program is up to date',
  HIRE_SWRAP_CHANGED: 'The seller\'s part of the key isn\'t the one that they signed. Don\'t pay; ask for the answer again',
  HIRE_ACCEPT_NOT_OPENED: 'The seller\'s answer can\'t be opened with this hire\'s key. Don\'t pay; ask for the answer again',
  HIRE_KEYS_DIFFER: 'The seller doesn\'t have the same key for this hire, so nothing they send could be read. Don\'t pay; order again',
  // Messages
  HIRE_MESSAGE_TOO_LONG: 'This is longer than one sealed message can hold. Split it, or send it as a file',
  HIRE_FRAME_FORM: 'A sealed message isn\'t in the form that it has to be, so it wasn\'t opened. Load it again; if it stays so, ask the other side to send it once more',
  HIRE_FRAME_VERSION: 'A sealed message is of a version that this program doesn\'t know. Update the program, then load it again',
  HIRE_FRAME_OTHER_HIRE: 'A sealed message belongs to another hire, so it wasn\'t opened',
  HIRE_FRAME_OWN: 'This sealed message was sent from this side, so there is nothing to do for it',
  HIRE_FRAME_SIGNATURE: 'A sealed message isn\'t signed by the other side of this hire, so it wasn\'t opened. Load it again; if it stays so, ask the other side whether they sent it',
  HIRE_FRAME_NOT_OPENED: 'A sealed message can\'t be opened with this hire\'s key. Ask the other side to send it once more',
  HIRE_FRAME_COMMIT: 'A sealed message says something else than what its sender put their name to, so it isn\'t shown. Ask the other side to send it once more',
  HIRE_FRAME_DONE: 'This message came before, so there is nothing more to do for it',
  HIRE_FRAME_AGAIN: 'Another message with this number was opened before, so this one wasn\'t. The other side\'s program works from an old copy of the hire\'s folder. It learns so from the next message that it gets from here; ask them to send this one once more',
  HIRE_FRAME_TOO_LATE: 'This message comes so late that nobody can tell any more whether it was handled before, so it wasn\'t opened. If it is still needed, ask the other side to send it once more',
  HIRE_FRAME_GAPS: 'Too many messages of the other side are missing, or their program was set up anew too often, so this message wasn\'t opened. Load the missing ones first, then this one again',
  HIRE_FRAMES_WAITING: 'This hire has 1,000 messages that wait to be sent or handled, and no more fit. Send or handle those first',
  HIRE_FRAME_KIND: 'This kind of message can\'t be sent, read or shown this way',
  HIRE_FRAME_NOTES: 'The note of which messages were sent and opened can\'t be read. Take the folder of this hire back from a copy',
  // Files
  HIRE_FILE_TOO_LARGE: 'A file of a hire has at most 100 MB. Split it into smaller ones',
  HIRE_FILE_INCOMPLETE: 'The sealed file ends too early, so it isn\'t complete. Load it again, and don\'t use what was written so far',
  HIRE_FILE_CHANGED: 'The sealed file isn\'t the one that the other side sent. Load it again, and don\'t use what was written so far; if it stays so, ask for the file once more',
  HIRE_FILE_NOT_DONE: 'The file isn\'t sealed to its end yet, so it can\'t be named to the other side. Seal it again',
  HIRE_FILES_FORM: 'The list of files isn\'t in the form that it has to be, so no file was opened. Ask the other side to send the files once more',
  HIRE_FILES_TOO_MANY: 'One list holds at most 50 files, and their names must fit into one message. Pack the files into one, or give them shorter names',
  // Delivery and disputes
  HIRE_LINE_OTHER_HIRE: 'This signed line is for another hire, so it doesn\'t count for this one',
  HIRE_DELIVERY_CHANGED: 'The sealed delivery isn\'t the one that the seller signed, or it is missing. Don\'t accept the work; ask the seller to deliver again',
  HIRE_REASON_CHANGED: 'The sealed reason isn\'t the one that the dispute was signed with, or it is missing. Don\'t count it; ask for the reason once more',
  HIRE_SHOWN_WRONG: 'This isn\'t what was sent: the text and its proof don\'t fit together. Don\'t count it',
  HIRE_PROOF_NEEDED: 'A complaint about data comes with its whole proof or with none: the key of the sale, the order and the delivery. Data that was sent a second time is only disputed with all three. Nothing was filed',
  HIRE_PROOF_KEY: 'This key doesn\'t open the data of this sale. Open the dispute with the program or the wallet that made the order, because that one has the key. Nothing was filed',
  // A sale of data or a skill
  HIRE_SALE_TERMS: 'What stands in the order isn\'t a sale that this edition of the dataset or skill can have, or this program doesn\'t know it. Update the program, or look at the dataset again',
  HIRE_SALE_RECORD: 'This is the record of another edition than the one that was ordered. Read the record of that edition, and check again',
  HIRE_SALE_LIST: 'What the seller sealed isn\'t what was ordered. Don\'t pay: an order that isn\'t paid ends by itself. If it is paid already, open a dispute with the proof',
  HIRE_SALE_PARTS: 'Junction41 doesn\'t have the parts that the seller\'s list names. Don\'t pay: load it again, and if it stays so, let the order end by itself',
  // SovGuard
  HIRE_SOVGUARD_UNKNOWN: 'This version doesn\'t know Junction41\'s SovGuard on this network, so nothing was checked. Update the program, or use a SovGuard of your own',
} as const;

export type HireErrorCode = keyof typeof SENTENCES;
export const HIRE_ERROR_CODES = Object.freeze(Object.keys(SENTENCES)) as readonly HireErrorCode[];

export class SealedHireError extends Error {
  readonly code: HireErrorCode;
  /** The field that isn't as it has to be, where there is one. */
  readonly field?: string;

  constructor(code: HireErrorCode, field?: string) {
    super(`${SENTENCES[code]}${field === undefined ? '' : ` (${field})`}.`);
    this.name = 'SealedHireError';
    this.code = code;
    if (field !== undefined) this.field = field;
  }
}
