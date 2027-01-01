/**
 * Whether an issue stands alone, with no publication around it (DESIGN 34.8): its publication's
 * verified head holds one entry, and the title in the edition's own frozen publication record is the
 * entry's title. The reader and Studio ask this one rule. It changes what is shown and nothing else:
 * an ordinary publication whose first issue shares its name answers true too.
 */
export const standsAlone = (headSize: number | undefined, frozenPublicationTitle: string | undefined, entryTitle: string): boolean =>
  headSize === 1 && frozenPublicationTitle === entryTitle;
