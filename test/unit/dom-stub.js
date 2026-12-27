// The match rules never touch the page, but the ball and player models paint small canvas
// textures when they are created. This is just enough of a document for that to work in Node.
const context = new Proxy(
  {},
  {
    get: (_, key) => (String(key).startsWith('create') ? () => ({ addColorStop() {} }) : () => {}),
    set: () => true,
  },
);
globalThis.document ??= { createElement: () => ({ width: 0, height: 0, getContext: () => context }) };
