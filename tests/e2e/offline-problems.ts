// Which problems the offline journey (offline.ts) causes on purpose, apart from the journey so a
// unit test can hold the rule to concrete lines (tests/unit/offline-problems.test.ts).

/** The addresses the journey fails on purpose while offline. */
const FAILED_ON_PURPOSE = ['/llms.txt', '/_astro/missing.js', '/write', '/read', '/brand'];

const OFFLINE = /ERR_INTERNET_DISCONNECTED|Failed to fetch|FetchEvent|Failed to load resource/;

/** A problem line without the page address the cdp helper puts first: the page is /write, which is also an address failed on purpose. */
const said = (problem: string) => problem.slice(problem.indexOf(' ') + 1);

/**
 * '/usage': a publish offline cannot send its usage report, which waits in the browser (DESIGN
 * 30.5). Only the failure to connect is on purpose. An answer from the endpoint is not: a 400 or a
 * 401 there means Studio sent a report the endpoint refuses.
 */
const usageOffline = (line: string) => /\/usage(\s|$)/.test(line) && /ERR_INTERNET_DISCONNECTED|Failed to fetch/.test(line) && !/responded with a status/.test(line);

/** Problems the cdp helper recorded, without the network failures the journey causes on purpose. */
export const unexpected = (problems: string[]) =>
  problems.filter((problem) => {
    const line = said(problem);
    if (/\/usage(\s|$)/.test(line)) return !usageOffline(line);
    return !(OFFLINE.test(problem) && FAILED_ON_PURPOSE.some((path) => problem.includes(path)));
  });
