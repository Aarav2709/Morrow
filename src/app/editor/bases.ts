// what a new ```base block starts with, a base to change into one's own
export const SAMPLE_BASE = `filters:
  and:
    - file.hasTag("book")
formulas:
  short: 'if(pages < 300, "yes", "")'
views:
  - type: table
    name: Books
    order: [file.name, author, rating, formula.short]
    sort:
      - property: rating
        direction: DESC
`;
