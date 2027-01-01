// The generated Worker types declare HTMLRewriter's `Element`, which merges with the DOM's and
// hides the DOM's variadic insertion methods. Tests reach both, so those signatures are put back.
interface Element {
  append(...nodes: (Node | string)[]): void;
  prepend(...nodes: (Node | string)[]): void;
  before(...nodes: (Node | string)[]): void;
  after(...nodes: (Node | string)[]): void;
  replaceWith(...nodes: (Node | string)[]): void;
}
