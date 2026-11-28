// The three sample entries the layout journeys publish, as Markdown: the theme study's short, medium
// and long texts (factory/experiments/themes/sample.ts), with what the product's body has and the
// study never did. The long entry adds an ordered list, a preformatted block and a rule, and
// its Weather section is made longer than 350 words, so broadsheet keeps that run in one column.
// The compiler refuses a table ("Tables are not supported", unsupported-syntax), so there is none.
// Pictures are `![alt](asset:<hash>)` paragraphs; the caller passes the hashes it attached.
import { SAMPLE, type Block } from '../../factory/experiments/themes/sample.ts';

export type SampleName = 'short' | 'medium' | 'long';
export const PICTURES: Record<SampleName, number> = { short: 0, medium: 1, long: 3 };
export const TITLES: Record<SampleName, string> = {
  short: 'Last boat',
  medium: 'The winter timetable',
  // Over 60 characters: the reader sets data-title="long".
  long: 'The last evening crossing of the year, and what the winter timetable changes',
};

const ORDERED = ['Check the red board at the top of the pier steps', 'Buy bread in town before noon', 'Be on the pier ten minutes early; the deckhand counts heads'];
const PRE = ['From town   Island   Back', '08:10       08:32    08:57', '15:40       16:02    16:27'].join('\n');
const WEATHER_MORE =
  'The skipper keeps his own log of the weather in a school exercise book on the chart table. Each line is a date, a wind, a sea and a word or two about the crossing, and the oldest books go back to the first winter he had the boat. He says he has never once read back through them, and that he would not know what to look for if he did, but he has not missed a day.';

const markdownOf = (block: Block, assets: string[]): string | null => {
  const [kind, value] = block;
  if (kind === 'img') return value < assets.length ? `![Picture ${value + 1}](asset:${assets[value]})` : null;
  if (kind === 'p') return value.replace('(#mix)', '(https://example.org/ferry)');
  if (kind === 'h2') return `## ${value}`;
  if (kind === 'quote') return `> ${value}`;
  return value.map((item) => `- ${item}`).join('\n');
};

/** The entry's Markdown with `assets` as its pictures (as many as the sample shows). */
export function sampleMarkdown(name: SampleName, assets: string[]): string {
  const out: string[] = [];
  for (const block of SAMPLE[name]) {
    const text = markdownOf(block, assets.slice(0, PICTURES[name]));
    if (text !== null) out.push(text);
    if (name !== 'long') continue;
    if (block[0] === 'ul') out.push(ORDERED.map((item, i) => `${i + 1}. ${item}`).join('\n'));
    if (block[0] === 'p' && block[1].startsWith('Fog is worse')) out.push('```\n' + PRE + '\n```', WEATHER_MORE);
    if (block[0] === 'p' && block[1].startsWith('None of this is on the timetable')) out.push('---');
  }
  return out.join('\n\n');
}

export const words = (markdown: string) => markdown.replace(/!\[[^\]]*\]\([^)]*\)/g, '').split(/\s+/).filter((w) => /\w/.test(w)).length;
