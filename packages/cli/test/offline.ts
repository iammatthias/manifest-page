/** For commands that must not reach the site: any request fails the test. */
export const offline = (() => {
  throw new Error('this command made a network request');
}) as unknown as typeof fetch;
