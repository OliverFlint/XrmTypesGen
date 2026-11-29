type TokenKind = 'comment' | 'string' | 'keyword' | 'type' | 'number' | 'punctuation';
type Token = { text: string; kind?: TokenKind };

const declarationToken = /(?<comment>\/\/[^\r\n]*|\/\*[\s\S]*?\*\/)|(?<string>"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*')|(?<keyword>\b(?:declare|namespace|type|interface|extends|readonly|export|keyof|typeof)\b)|(?<type>\b(?:[A-Z][\w$]*|any|boolean|never|null|number|object|string|undefined|unknown|void)\b)|(?<number>\b\d+\b)|(?<punctuation>[{}()[\].,:;?&|<>=])/g;

export function tokenizeDeclaration(content: string): Token[] {
  const tokens: Token[] = [];
  let offset = 0;
  for (const match of content.matchAll(declarationToken)) {
    if (match.index > offset) tokens.push({ text: content.slice(offset, match.index) });
    const kind = Object.keys(match.groups ?? {}).find(key => match.groups?.[key] !== undefined) as TokenKind;
    tokens.push({ text: match[0], kind });
    offset = match.index + match[0].length;
  }
  if (offset < content.length) tokens.push({ text: content.slice(offset) });
  return tokens;
}

export function highlightDeclaration(element: HTMLElement, content: string) {
  const document = element.ownerDocument;
  const fragment = document.createDocumentFragment();
  for (const token of tokenizeDeclaration(content)) {
    if (!token.kind) {
      fragment.append(token.text);
      continue;
    }
    const span = document.createElement('span');
    span.className = `code-${token.kind}`;
    span.textContent = token.text;
    fragment.append(span);
  }
  element.replaceChildren(fragment);
}
