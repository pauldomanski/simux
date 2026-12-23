/** "the" before a name, unless the name already starts with "The " in any case: "The Bakery" stays "The Bakery",
 *  "Bookshop" becomes "the Bookshop". An empty name reads as a bare "the". */
export function withThe(name: string): string {
  const trimmed = name.trim();
  if (trimmed === '') return 'the';
  return /^the\s/i.test(trimmed) ? trimmed : `the ${trimmed}`;
}
