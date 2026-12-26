/** rules/skills.json: the words on skill packages, out of src/sovskills/words.ts. */
export const skillsOf = ({ REFUSALS, NEEDS, ORDERS, SAYS, EVERYDAY, RESULTS, RESULT_REASONS, WITHDRAWN_REASONS }) => ({
  about: 'Skill packages (part 15 of RULES.md): why a package is refused, what a seller says that a skill needs, and which lines of one act by themselves, what somebody who looked at one can say, and why one is withdrawn, each with the words for it, so that every program says the same. '
    + 'The words in braces are filled in: {file}, {other} (a second file), {line}, {what} (the number of a character), {value}, and the name of a number in defaults.json with its unit, such as {skill-packed}. '
    + "Where a file is named and a text has no place for it, it stands at the end after a colon: 'The zip is damaged: notes.txt.' What can't be seen in a name is written as \\u200b, and a name of more than 250 characters is cut. "
    + 'Examples, right and wrong, are in odd/skills/: `zip` is a package in base64 and `read` the answer to it; `texts` and `needs` are the texts of a package and what its seller says, `found` what was not said, and `orders` the lines and files that act.',
  list: {
    what: 'The list of the files of a package. SHA-256 of its bytes stands for the whole package, file by file.',
    form: '{"v":1,"files":[{"path":"SKILL.md","size":120,"sha256":"64 hex digits in small letters"}]}',
    rule: 'Compact JSON in UTF-8, exactly as JSON.stringify writes it, with the names in this order. The files stand in the order of their paths, compared by UTF-16 units. A path counts from SKILL.md on: where one folder holds everything, that folder is left out. Any other form is refused.',
  },
  refusals: REFUSALS,
  needs: NEEDS,
  orders: ORDERS,
  says: SAYS,
  results: { what: RESULTS, reasons: RESULT_REASONS },
  withdrawn: WITHDRAWN_REASONS,
  everyday: EVERYDAY,
});
