// Single-pass syntax highlighter: O(n) in the length of the file.
// Each source character is consumed by exactly one token, so user text is
// escaped once and generated markup is never re-scanned.

const words = list => new Set(list.split(' '));

const LANGUAGES = {
  js: {
    comment: '\\/\\/[^\\n]*',
    keywords: words('const let var function require module exports return if else for async await new try catch finally')
  },
  python: {
    comment: '#[^\\n]*',
    decorator: '@\\w+',
    keywords: words('from import def class return if else elif for in async await True False None with as try finally raise not'),
    types: words('str int float bool list dict Any Optional List BaseModel')
  },
  csharp: {
    comment: '\\/\\/[^\\n]*',
    decorator: '\\[[A-Za-z][^\\]\\n]*\\]?',
    keywords: words('using namespace class public private protected static void var new return if else string int long bool double object null async await'),
    types: words('IActionResult ControllerBase ApiController FromBody FromRoute FromQuery Ok NotFound BadRequest')
  },
  java: {
    comment: '\\/\\/[^\\n]*',
    decorator: '@\\w+',
    keywords: words('package import public private protected class interface extends implements new return if else for while void static final null true false this super throws throw'),
    types: words('String Integer Long Double Boolean Object List Map ResponseEntity RestController GetMapping PostMapping PutMapping PatchMapping DeleteMapping RequestMapping PathVariable RequestBody SpringApplication')
  },
  json: { keywords: words('true false null'), keys: true },
  xml: { decorator: '<\\/?[\\w.]+|\\/?>', decoratorClass: 'hl-kw', keywords: words('') }
};

// An unterminated string runs to the end of its line instead of being retried
// from every following quote.
const STRING = '"(?:[^"\\\\\\n]|\\\\.)*"?|\'(?:[^\'\\\\\\n]|\\\\.)*\'?';

for (const rules of Object.values(LANGUAGES)) {
  rules.pattern = new RegExp([
    `(${rules.comment || '(?!)'})`,
    `(${STRING})`,
    `(${rules.decorator || '(?!)'})`,
    '([A-Za-z_]\\w*)',
    '(\\d+(?:\\.\\d*)?)'
  ].join('|'), 'g');
}

const ENTITIES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const escapeHtml = text => text.replace(/[&<>"']/g, c => ENTITIES[c]);

function rulesFor(language, filename = '') {
  if (/\.(json|properties)$/.test(filename)) return LANGUAGES.json;
  if (/\.(csproj|xml)$/.test(filename)) return LANGUAGES.xml;
  return LANGUAGES[language] || LANGUAGES.js;
}

function highlight(code, language, filename) {
  if (!code) return '';
  const rules = rulesFor(language, filename);
  const colon = /\s*:/y;
  const out = [];
  let end = 0;

  for (const match of code.matchAll(rules.pattern)) {
    const [text, comment, string, decorator, word, number] = match;
    let cls = null;
    if (comment) cls = 'hl-comment';
    else if (string) {
      colon.lastIndex = match.index + text.length;
      cls = rules.keys && colon.test(code) ? 'hl-key' : 'hl-str';
    } else if (decorator) cls = rules.decoratorClass || 'hl-decorator';
    else if (word) cls = rules.keywords.has(word) ? 'hl-kw' : rules.types && rules.types.has(word) ? 'hl-type' : null;
    else if (number) cls = 'hl-num';

    if (!cls) continue;
    out.push(escapeHtml(code.slice(end, match.index)), `<span class="${cls}">${escapeHtml(text)}</span>`);
    end = match.index + text.length;
  }
  out.push(escapeHtml(code.slice(end)));
  return out.join('');
}

module.exports = { highlight, escapeHtml };
