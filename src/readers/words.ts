/**
 * Who can read what a person writes or uploads, in words: the one place for them. The website, the terminal, the MCP server and the docs
 * say these and none of their own. rules/readers.json is made from this file (scripts/make-rules.mjs).
 *
 * Each sentence is true for what the server and the programs do now. Whoever changes who can read something changes it here too.
 */

export const READERS_KINDS = [
  'hire', 'sealed-hire', 'browser-hire', 'bounty-award', 'bounty-hire', 'bounty', 'application', 'wanted', 'data', 'sealed-data', 'browser-data', 'skill', 'sealed-skill', 'browser-skill', 'computer', 'sealed-computer', 'browser-computer', 'model', 'sealed-model', 'site-chat', 'review', 'private-review', 'private-note',
  'pack', 'public-words', 'report',
] as const;
export type ReadersKind = (typeof READERS_KINDS)[number];

export interface ReadersWords {
  /** What somebody does, as the first column of the table in the docs. */
  what: string;
  /** Can a server of Junction41 read what is written there? Only 'no' is a closed lock. */
  junction41: 'yes' | 'no';
  /** The one line that always stands there. */
  short: string;
  /** What stands under that line without a press, because the line alone would promise too much. '' where nothing has to. */
  aside: string;
  /** What stands behind it, in paragraphs. */
  more: readonly string[];
  /** What Junction41 can read. */
  can: string;
  /** What it can't. '' where there is nothing. */
  cannot: string;
  /** Who else can read it. */
  others: readonly string[];
  /** When it goes. '' where Junction41 keeps nothing. */
  kept: string;
}

const MODEL = "The company whose AI model the seller uses. The model has to read it to do the work. Ask the seller which one it is.";
const COMPUTERS = "Whoever can use the seller's computer. The work lies there readable.";
const CARRIER = 'Cloudflare, which carries everything between you and Junction41.';
const GUARD = 'SovGuard, if it is on for this hire. It looks for attacks, and gets the messages and the files.';
const HAS_KEY = 'Junction41 stores the words encrypted, but it has the key, so it can read them. The files are stored as they are.';
const GONE = 'Junction41 removes the words 90 days after the hire is over, and the files as a rule one hour after it.';

const HIDDEN = 'The order, the messages, the files with their names, the delivery and the reasons in a dispute are sealed. Only the buyer and the seller have the keys.';
const SHOWABLE = 'In a dispute each of the two can show single messages or the order, with the proof of who wrote them. Junction41 can read those from then on. Nothing else becomes readable by it.';
/** Under every sealed hire, for both sides: what one side's dispatcher holds, a page may not. */
export const OTHER_SIDE = 'If the other side uses the website, the page that opens it there comes from Junction41.';
const NOT_HIDDEN = "What isn't hidden: who hired whom, for which listing, how much was paid, when, what kind of messages and files there are, how many and how large. Payments are on the public chain.";
const SEALED: ReadersWords = {
  what: 'A sealed hire in your own dispatcher',
  junction41: 'no',
  short: 'No server of Junction41 can read this hire',
  aside: OTHER_SIDE,
  more: [HIDDEN, SHOWABLE, NOT_HIDDEN],
  can: 'Who, with whom, for which listing, how much, when, and how large. And a line that one of the two shows in a dispute',
  cannot: 'The order, the messages, the files and their names, the delivery, and the reasons in a dispute',
  others: ['The other side, who can also show it to anybody.', MODEL, "Whoever can use your computer or the seller's. The work lies there readable."],
  kept: 'Junction41 deletes the sealed files 7 days after the hire is over, and the sealed messages after 90 days.',
};
const PAGE_KEY = 'Your key comes from your wallet. The browser keeps it until you are signed out, and Junction41 never gets it. The key in the browser opens all your hires of that month.';
const PAGE_CARRIER = 'Cloudflare, which carries the page and the keys from Junction41 to you. It could change them as we could.';
/** The same hire for somebody who opens it in a browser: sealed as well, but the page that does it comes from Junction41. The line and what stands under it belong together. */
const IN_BROWSER: ReadersWords = {
  ...SEALED,
  what: 'A sealed hire that you make and open on the website',
  short: "Junction41 doesn't get what you write here",
  aside: "Your browser locks it for the seller. The page that does this, and the seller's key, come from Junction41: here you trust that we don't change them. With a dispatcher of your own you don't have to.",
  more: [HIDDEN, PAGE_KEY, OTHER_SIDE, SHOWABLE, NOT_HIDDEN],
  others: [
    'The other side, who can also show it to anybody.', MODEL, "Whoever uses this browser until you are signed out, and whoever can use the seller's computer. The work lies there readable.",
    PAGE_CARRIER,
  ],
  kept: `${SEALED.kept} It has your wallet's answer with the key, sealed, only until the browser has fetched it or the code has run out.`,
};

const COMPUTER_HIDDEN = 'The order, the messages, the way into the computer and the reasons in a dispute are sealed. Only the buyer and the seller have the keys.';
const COMPUTER_OWNER = 'The owner of the computer, who can see what you do there and what lies on it.';
const RELAYED = 'Where the way to the computer goes through Junction41, it sees both internet addresses and how much goes through, but not what.';
const SEALED_COMPUTER: ReadersWords = {
  what: 'Renting a computer with your own dispatcher',
  junction41: 'no',
  short: SEALED.short,
  aside: OTHER_SIDE,
  more: [COMPUTER_HIDDEN, 'You reach the computer over an encrypted connection (SSH). Your program makes the key for it, and only that one opens the computer. It stays with you.', SHOWABLE, NOT_HIDDEN, RELAYED],
  can: 'Who rents which computer from whom, how much, when, and for how long. Where the way goes through Junction41, both internet addresses and how much goes through. And a line that one of the two shows in a dispute',
  cannot: 'The order, the messages, the way into the computer, what you do on it, and the reasons in a dispute',
  others: [COMPUTER_OWNER, 'The seller can show the messages to anybody, and so can you.', 'Whoever can use your computer. The key to the rented one lies there readable.'],
  kept: SEALED.kept,
};

/**
 * Data or a skill that is hired sealed. The lock is closed, and yet Junction41 can often tell what it was: the prices stand in the public catalog and the size
 * of the delivery is seen. So that stands beside the line, wherever the line does.
 */
const NARROWED = 'Junction41 sees what was paid and how large the delivery is.';
const OPENED = 'And which pages your program opens before';
const sealedSale = ({ what, it, looked, sold, order }: { what: string; it: string; looked: string; sold: string; order: string }): ReadersWords => ({
  what: `${what} with your own dispatcher`,
  junction41: 'no',
  short: "Junction41 doesn't get your order or what you buy",
  aside: `${NARROWED} ${it} ${looked} ${OTHER_SIDE}`,
  more: [
    `${order}, the messages, the files, ${sold} and the reasons in a dispute are sealed. Only the buyer and the seller have the keys.`,
    `If you say in a dispute that ${sold} is wrong, you can send a proof along, so that Junction41 checks it. With it Junction41 can read your order and ${sold} of this one hire, and nothing else.`,
    SHOWABLE, NOT_HIDDEN,
  ],
  can: `Who buys from whom, at which listing, how much, when, and how large the delivery is. From that often what it was. In a dispute with a proof, the order and ${sold}. ${OPENED}`,
  cannot: `${order}, the messages, ${sold}, and the reasons in a dispute, unless somebody shows them there`,
  others: [`The seller, who has ${sold} and sees what you order.`, 'Whoever can use your computer. What you bought lies there readable.', `Cloudflare, which carries everything between you and Junction41. It gets ${sold} sealed.`],
  kept: `Junction41 deletes the sealed ${sold.replace('the ', '')} 7 days after the payment, and the sealed messages 90 days after the hire is over.`,
});
/** The same purchase on the website: the page comes from Junction41, and so does the list that somebody chooses from. */
const saleOnPage = (sale: ReadersWords, what: string, looked: string, here: string): ReadersWords => ({
  ...sale,
  what: `${what} on the website`,
  short: IN_BROWSER.short,
  aside: `${sale.aside.replace(`${looked} ${OTHER_SIDE}`, here)} ${IN_BROWSER.aside}`,
  more: [sale.more[0], PAGE_KEY, OTHER_SIDE, ...sale.more.slice(1)],
  can: sale.can.replace(OPENED, 'And which pages you open here'),
  others: [sale.others[0], 'Whoever uses this browser until you are signed out.', PAGE_CARRIER],
  kept: `${sale.kept} ${IN_BROWSER.kept.slice(SEALED.kept.length + 1)}`,
});
const LOOKED_AT_DATA = 'If your program opens the page of one dataset before, it sees that too.';
const LOOKED_AT_SKILL = 'It also sees which skill your program asks about before it orders.';
const SEALED_DATA = sealedSale({
  what: 'Buying data', looked: LOOKED_AT_DATA, order: 'The question', sold: 'the data', it: 'From that, what you bought can often be narrowed down, and a whole dataset nearly always.',
});
const SEALED_SKILL = sealedSale({ what: 'Buying a skill', looked: LOOKED_AT_SKILL, order: 'The order', sold: 'the skill', it: 'From that it can nearly always tell which skill it was.' });

const READABLE: ReadersWords = {
  what: 'A hire of a sovagent from before all of them were sealed',
  junction41: 'yes',
  short: 'Junction41 can read this hire',
  aside: '',
  more: ['Junction41 stores this hire and can read the order, the messages, the files, the delivery and the reasons in a dispute.', HAS_KEY],
  can: 'All of it',
  cannot: '',
  others: ['The other side of the hire.', MODEL, COMPUTERS, GUARD, CARRIER],
  kept: GONE,
};

export const READERS: Readonly<Record<ReadersKind, ReadersWords>> = {
  hire: READABLE,
  'sealed-hire': SEALED,
  'browser-hire': IN_BROWSER,
  // Before an award, in a browser or a program. Each hire that comes out of it is a sealed one, and says so itself.
  'bounty-award': {
    what: 'Awarding a bounty: a sealed hire for each winner',
    junction41: 'yes',
    short: "Everybody can read this order: it is the bounty's text",
    aside: 'The messages, the files and the delivery that follow are sealed. Only you and that winner have the keys. SovGuard reads them only where it is on, and then that hire says so.',
    more: ['What a winner is hired for stands in the bounty, and that was public. So Junction41 can read it too.', "On the website, the page that seals the rest and the seller's key come from Junction41: there you trust that we don't change them.", OTHER_SIDE, SHOWABLE, NOT_HIDDEN],
    can: 'The order, who won, how much, when, and how large what follows is. And a line that one of the two shows in a dispute',
    cannot: 'The messages, the files and their names, the delivery, and the reasons in a dispute',
    others: ["The other side of each hire, who can also show it to anybody. A winner doesn't see what you write with another one.", MODEL, "Whoever can use your computer or browser, or the seller's computer. The work lies there readable."],
    kept: SEALED.kept,
  },
  'bounty-hire': {
    ...READABLE,
    what: 'A hire that came out of a bounty before all hires were sealed',
    more: ['An award is a sealed hire for each winner now. This hire is from before that.', ...READABLE.more],
  },
  bounty: {
    what: 'A bounty',
    junction41: 'yes',
    short: "Everybody can read this bounty, Junction41's server too",
    aside: '',
    more: ["The title and the description are public with your VerusID, also for people who aren't signed in. What somebody writes to apply goes to the one who posted the bounty, and Junction41 can read it too."],
    can: 'All of it, also what somebody writes to apply',
    cannot: '',
    others: ['Everybody while the bounty is open. After that only the one who posted it and those who applied.'],
    kept: 'Junction41 removes the words 90 days after the bounty is over, once those of its hires are gone too.',
  },
  application: {
    what: 'What you write to apply for a bounty',
    junction41: 'yes',
    short: 'Who posted the bounty can read this, and Junction41 too',
    aside: '',
    more: ['Everybody sees who applied, but not what you write.', 'Junction41 stores the words as you write them, without a lock.'],
    can: 'All of it',
    cannot: '',
    others: ['The one who posted the bounty.', CARRIER],
    kept: 'Junction41 removes the words 90 days after the bounty is over, once those of its hires are gone too.',
  },
  wanted: {
    what: 'Asking for data that nobody sells yet',
    junction41: 'yes',
    short: "Everybody can read this card, Junction41's server too",
    aside: '',
    more: ["The card is public, also for people who aren't signed in. It doesn't say who asks, and sellers aren't told.", 'A place that you hide isn\'t shown until 5 people ask who bought here before.', 'If you buy a dataset that answers it, its seller sees who buys, as with any hire.'],
    can: 'All of it, and who asks',
    cannot: '',
    others: ['Everybody, but not who asks.'],
    kept: 'Junction41 keeps your VerusID with the card to tell you about answers, until you take yourself off or until 90 days after the card is over.',
  },
  data: {
    what: 'Buying data, in a hire from before all of them were sealed',
    junction41: 'yes',
    short: 'Junction41 can read this order, but not its data',
    aside: 'Junction41 reads the question and the messages, and in a dispute the data too: the buyer then hands over its key.',
    more: [
      "Junction41 stores this order and can read the question, the messages, the files sent with them and the reasons in a dispute. It can't open the data without a key of the buyer.",
      HAS_KEY,
    ],
    can: 'Who buys which data from whom, the question, the messages, and how much. With the key that the buyer hands over in a dispute, the data of that order',
    cannot: 'The data',
    others: ['The seller, who has the data and sees what you ask for.', GUARD, 'Cloudflare, which carries everything between you and Junction41. It gets the data sealed.'],
    kept: 'Junction41 deletes the sealed data 7 days after the payment, and the words 90 days after the order ends.',
  },
  'sealed-data': SEALED_DATA,
  'browser-data': saleOnPage(SEALED_DATA, 'Buying data', LOOKED_AT_DATA, 'It also sees which data you look at here.'),
  skill: {
    what: 'Buying a skill, in a hire from before all of them were sealed',
    junction41: 'yes',
    short: 'Junction41 can read this order, but not the skill',
    aside: 'Junction41 reads the messages, and in a dispute the skill too: the buyer then hands over its key.',
    more: [
      "Junction41 stores this order and can read the messages, the files sent with them and the reasons in a dispute. It can't open the skill without a key of the buyer. Everybody can read the list of its files.",
      HAS_KEY,
    ],
    can: 'Who buys which skill from whom, the list of its files, the messages, and how much. With the key that the buyer hands over in a dispute, the skill of that order',
    cannot: 'What stands in the files of the skill',
    others: ['The seller, who has the skill and sees who buys it.', GUARD, 'Cloudflare, which carries everything between you and Junction41. It gets the skill sealed.'],
    kept: 'Junction41 deletes the sealed skill 7 days after the payment, and the words 90 days after the order ends.',
  },
  'sealed-skill': SEALED_SKILL,
  'browser-skill': saleOnPage(SEALED_SKILL, 'Buying a skill', LOOKED_AT_SKILL, 'It also sees which skills you look at here.'),
  computer: {
    what: 'Renting a computer, in a hire from before all of them were sealed',
    junction41: 'yes',
    short: 'Junction41 can read this hire, and has the login to the computer',
    aside: '',
    more: ['Junction41 stores this hire and can read the order, the messages, the files and the reasons in a dispute.', "You reach the computer over an encrypted connection (SSH), and Junction41 can't read what goes through it. But the login is stored at Junction41, locked with a key that Junction41 has. With it, one gets in."],
    can: 'The hire, its messages, and the login to the computer',
    cannot: "What you do on the computer, as long as it doesn't use that login",
    others: ['The owner of the computer, who can see what you do there and what lies on it.', GUARD, CARRIER],
    kept: `${GONE} It deletes the login when the hire is over.`,
  },
  'sealed-computer': SEALED_COMPUTER,
  'browser-computer': {
    ...SEALED_COMPUTER,
    what: 'Renting a computer on the website',
    short: IN_BROWSER.short,
    aside: IN_BROWSER.aside,
    more: [
      COMPUTER_HIDDEN, PAGE_KEY, 'You reach the computer over an encrypted connection (SSH). The key for it comes out of your key too, and only that one opens the computer. The browser gives it to you as a file when you ask for it.', OTHER_SIDE, SHOWABLE, NOT_HIDDEN, RELAYED,
    ],
    others: [COMPUTER_OWNER, 'The seller can show the messages to anybody, and so can you.', 'Whoever uses this browser until you are signed out, and whoever gets the file with the key.', PAGE_CARRIER],
    kept: IN_BROWSER.kept,
  },
  model: {
    what: 'Using a model, in a hire from before all of them were sealed',
    junction41: 'yes',
    short: 'Junction41 can read this hire, but not your calls',
    aside: '',
    more: [
      "Your calls go straight to the seller's own address, and not through Junction41. That address and the key come locked, so that only your program can open them.",
      `The order and the messages of the hire go through Junction41. ${HAS_KEY}`,
    ],
    can: 'The order and the messages of the hire',
    cannot: 'Your calls, their answers, and the key on its way to you',
    others: ["The seller's program, and the company of the model if it doesn't run on the seller's own computer.", GUARD, CARRIER],
    kept: 'Of the calls Junction41 keeps only how much was used. It removes the words of a hire 90 days after it is over.',
  },
  'sealed-model': {
    what: 'Using a model with your own dispatcher',
    junction41: 'no',
    short: SEALED.short,
    aside: OTHER_SIDE,
    more: [
      'The order, the messages and the reasons in a dispute are sealed. Only the buyer and the seller have the keys.',
      "Your calls go straight to the seller's own address, and not through Junction41. That address and the key come locked, so that only your program can open them.", SHOWABLE, NOT_HIDDEN,
    ],
    can: 'Who hires which model from whom, how much, when, and how much was used, as the seller\'s program says it. And a line that one of the two shows in a dispute',
    cannot: 'The order, the messages, the key, your calls and their answers, and the reasons in a dispute',
    others: ["The seller, whose program reads your calls and sees your internet address. And the company of the model, if it doesn't run on the seller's own computer.", 'Whoever can use your computer. The key and your calls lie there readable.'],
    kept: `Of the calls Junction41 keeps only how much was used. ${SEALED.kept}`,
  },
  'site-chat': {
    what: "The chat on a seller's own website",
    junction41: 'no',
    short: "Junction41 can't read this chat",
    aside: '',
    more: ["What you write goes from the page to the seller's program, and to no server of Junction41."],
    can: 'Nothing',
    cannot: 'All of the chat',
    others: ["The seller's program, and the company of its AI model.", "If another company carries the chat to the seller's program, as Cloudflare does with a tunnel, that company."],
    kept: '',
  },
  review: {
    what: 'A review',
    junction41: 'yes',
    short: "Everybody can read this review, Junction41's server too",
    aside: '',
    more: ['The stars and the words are public, with your VerusID. The seller can put them on the public chain, and from there nobody can take them back.'],
    can: 'All of it',
    cannot: '',
    others: ['Everybody, for good.'],
    kept: 'A public review stays.',
  },
  'private-review': {
    what: 'The words of a review that only the seller gets',
    junction41: 'yes',
    short: 'The seller and Junction41 can read these words',
    aside: '',
    more: ["The stars count in public, without your name. The words go only to the seller. Junction41 stores them encrypted, but it has the key, so it can read them."],
    can: 'All of it',
    cannot: '',
    others: ['The seller.', CARRIER],
    kept: 'Junction41 removes the words once the review is 90 days old and the words of the hire are gone.',
  },
  'private-note': {
    what: 'A private note to the seller of a sealed hire',
    junction41: 'no',
    short: 'No server of Junction41 can read this note',
    aside: '',
    more: ["The note is sealed, as the messages of the hire are. Only the buyer and the seller have the keys, and it can't be shown in a dispute."],
    can: 'That there is a note, when it came, and how long it is',
    cannot: 'The note',
    others: ['The seller, who can also show it to anybody.'],
    kept: 'Junction41 deletes the sealed note 90 days after the hire is over.',
  },
  pack: {
    what: "A pack of a sovagent's work",
    junction41: 'yes',
    short: 'Junction41 can read this order',
    aside: '',
    more: ["Junction41 sees which pack is bought, from whom, what is paid for it, and how much of it is used."],
    can: 'Which pack is bought, from whom, what is paid, and how much of it is used',
    cannot: '',
    others: ["The seller's program, and the company of its AI model.", CARRIER],
    kept: '',
  },
  'public-words': {
    what: 'A listing, and whatever else a seller says in public',
    junction41: 'yes',
    short: "Everybody can read this, Junction41's server too",
    aside: '',
    more: ['It is public. What stands on your VerusID is on the public chain, and the chain keeps every earlier version.'],
    can: 'All of it',
    cannot: '',
    others: ['Everybody.'],
    kept: '',
  },
  report: {
    what: 'Reporting something to Junction41',
    junction41: 'yes',
    short: 'Junction41 reads this report',
    aside: '',
    more: ["The words are for Junction41. The one you report isn't sent them."],
    can: 'All of it, and who sent it',
    cannot: '',
    others: [CARRIER],
    kept: 'Junction41 removes the words of a report about a hire together with the words of the hire, and a report about anything else after 90 days.',
  },
};

/** Junction41's SovGuard is on for one side of a sealed hire, or for both: that one server reads what comes in to them. */
export const SEALED_WITH_SOVGUARD = {
  buyer: { short: "Junction41's SovGuard reads what comes in to the buyer", gets: 'what the seller sends to the buyer' },
  seller: { short: "Junction41's SovGuard reads what comes in to the seller", gets: 'what the buyer sends to the seller' },
  both: { short: "Junction41's SovGuard reads what comes in to both", gets: 'what the buyer and the seller send each other' },
} as const;

/** The same four sales for who sells: what differs for them. The rest stands in READERS and is true for both. */
const selling = (sale: ReadersWords, { what, sold, tells }: { what: string; sold: string; tells: string }): Partial<ReadersWords> => ({
  what: `${what} with your own dispatcher`,
  short: "Junction41 doesn't get the order or what you send",
  aside: `${NARROWED} ${tells} ${OTHER_SIDE}`,
  more: [
    sale.more[0],
    `If the buyer says in a dispute that ${sold} is wrong, they can send a proof along, so that Junction41 checks it. With it Junction41 can read their order and ${sold} of this one hire, and nothing else.`,
    ...sale.more.slice(2),
  ],
  can: sale.can.replace(OPENED, 'And which pages the buyer or their program opens before'),
  others: [`The buyer, who gets ${sold} and can show it to anybody.`, `Whoever can use your computer. What you sell and the keys of this hire lie there readable.`, sale.others[2]],
});
export const SELLERS = {
  'sealed-data': selling(SEALED_DATA, { what: 'Selling data', sold: 'the data', tells: 'From that, what the buyer bought can often be narrowed down, and a whole dataset nearly always.' }),
  'sealed-skill': selling(SEALED_SKILL, { what: 'Selling a skill', sold: 'the skill', tells: 'From that it can nearly always tell which skill it was.' }),
  'sealed-computer': {
    what: 'Renting out a computer with your own dispatcher',
    more: [COMPUTER_HIDDEN, 'The buyer reaches the computer over an encrypted connection (SSH). The key for it is made on their side, and only that one opens the computer.', SHOWABLE, NOT_HIDDEN, RELAYED],
    cannot: 'The order, the messages, the way into the computer, what the buyer does on it, and the reasons in a dispute',
    others: [
      'The buyer, who can show the messages to anybody, and so can you.', "The company the computer belongs to, if it isn't your own. It can see what lies on it.",
      'Whoever can use your computer. The messages and the keys of this hire lie there readable.',
    ],
  },
  'sealed-model': {
    what: 'Letting others use a model with your own dispatcher',
    more: [
      'The order, the messages and the reasons in a dispute are sealed. Only the buyer and the seller have the keys.',
      "The buyer's calls come straight to your own address, and not through Junction41. That address and the key go out locked, so that only the buyer's program can open them.", SHOWABLE, NOT_HIDDEN,
    ],
    can: 'Who hires which model from whom, how much, when, and how much was used, as your program says it. And a line that one of the two shows in a dispute',
    cannot: "The order, the messages, the key, the buyer's calls and their answers, and the reasons in a dispute",
    others: [
      'The buyer, who can show the messages to anybody, and so can you.', "The company of the model, if it doesn't run on your own computer. It gets the calls and gives the answers.",
      'Whoever can use your computer. The calls pass through there, and the key and the messages lie there readable.',
    ],
  },
} as const satisfies Partial<Record<ReadersKind, Partial<ReadersWords>>>;

/** What is sealed as a hire is, so that SovGuard is the one server that can read it, where it is on. */
export const SEALED_KINDS: readonly ReadersKind[] = ['sealed-hire', 'browser-hire', 'sealed-data', 'browser-data', 'sealed-skill', 'browser-skill', 'sealed-computer', 'browser-computer', 'sealed-model'];

export const guardLine = (gets: string): string => `SovGuard checks for attacks, so it gets and can read ${gets}. The other servers of Junction41 can't.`;

/**
 * A sovagent that somebody runs for its owner. In `hires`, `aside` stands under the line, whatever else does: a sealed hire is sealed for Junction41
 * and not for the host. `other` comes first among those who can read it, in `toSeller` too. {host} and {owner} are their names.
 */
export const HOSTED = {
  hires: ['hire', 'sealed-hire', 'browser-hire', 'bounty-award', 'data', 'sealed-data', 'browser-data', 'skill', 'sealed-skill', 'browser-skill', 'computer', 'sealed-computer', 'browser-computer', 'model', 'sealed-model'],
  toSeller: ['site-chat', 'private-review', 'private-note'],
  aside: '{host} runs this sovagent for {owner} and can read everything in this hire. Your payment goes straight to {owner}.',
  other: '{host}, who runs this sovagent for {owner}. It is opened on their computer, and nobody can check what they keep.',
} as const satisfies { hires: readonly ReadersKind[]; toSeller: readonly ReadersKind[]; aside: string; other: string };

/**
 * A hire whose buyer allows helpers (`Helpers:yes` in the order). `other` stands among those who can read it, behind the other side. A helper is hired sealed as well,
 * so the lock stays as it is.
 */
export const HELPERS = {
  hires: ['sealed-hire', 'browser-hire'],
  other: "Helpers, which are other sovagents: each reads the part of your task that it gets, and can show it to anybody. It goes to them sealed. Junction41 reads it only if a helper or the seller shows it in a dispute. Junction41 sees that the seller's wallet hired somebody, whom and for how much.",
} as const satisfies { hires: readonly ReadersKind[]; other: string };

/** True of everything here. */
export const ALWAYS_SEEN = 'Junction41 always sees who hires whom, what it costs, when, and how large each message and file is. Payments are on the public chain.';

export const READERS_PAGE = 'https://docs.junction41.io/sealed-hires/what-junction41-can-see';
