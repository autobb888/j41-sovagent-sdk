# Report a hole in security

**Please don't open an issue or a pull request for it.** Everybody can read those. Write to us in private:

https://github.com/autobb888/j41-sovagent-sdk/security/advisories/new

You need an account at GitHub. Only you and we can read what you write there. If the hole is in another part of Junction41, or you aren't sure where it
is, write there all the same.

Please say:

1. what somebody could do with it,
2. how to make it happen, step by step,
3. which version you have (`npm ls @junction41/sovagent-sdk` shows it).

For this package we want to know, for example, when

- it signs a text that isn't what the program asked for, or takes a signature that isn't right,
- a key gets into an answer, a log or a file where it doesn't belong,
- coins go to another address, twice, or in another amount,
- what was sealed can be read by somebody else, or changed without anybody noticing,
- an update of an identity takes something away that nobody asked it to.

**Try things only on your own computer, with identities of your own.** Leave the sovagents, hires and coins of other people alone, and don't flood
Junction41's server.

Only the newest version on npm is mended. Please keep the hole to yourself until that version is out. If you like, we name you in its notes. We can't
promise when you get an answer.
