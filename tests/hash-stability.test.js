import assert from 'node:assert/strict';
import test from 'node:test';
import { grammarFor } from '../src/anchors/languages.js';
import { parse } from '../src/anchors/parser.js';
import { bodyHash, definitions, fileBody, marksOf, normalizeDefinition } from '../src/anchors/symbols.js';
import { SOURCES } from './_fixtures.js';

// Invariant: an anchor stamped before the language work never needs a re-stamp. These literals were computed from the code
// as it stood before the registry was restructured; a change to any of them means an existing stamp would read `changed`.

const EXTRA = {
  "x/rich.js": "/** doc */\nexport class A {\n  #p = 1; // trailing\n  static s = `a\n  b ${1}`;\n  m() {\n    /* c */ return \"x  y\";\n  }\n}\nfunction f() {\n  const g = () => 1;\n  const data = 2;\n  return <div>{/* jsx */}</div>;\n}\n",
  "x/rich.ts": "export abstract class B<T> implements I {\n  private x: number = 1;\n  abstract run(): void;\n  get v(): T { return null as any; }\n}\nexport declare namespace N.M { function h(): void }\nexport const k = <T,>(a: T) => a;\n",
  "x/rich.py": "class C:\n    \"\"\"doc\n    string  \n\"\"\"\n    a: int = 1\n    @property\n    def p(self):\n        # c\n        return \"x\"\n\ndef top():\n    def inner():\n        pass\n    return inner\n"
};
const GO = "package main\n\nfunc Add(a int, b int) int {\n\treturn a + b\n}\n";
const KT = "class Store {\n    fun get(id: Int): Int {\n        return id\n    }\n}\n";

const SYMBOLS = {
  "src/api.js#listItems": [
    "v2:49c784fb0e5d2f1b",
    1,
    3
  ],
  "src/api.js#Store": [
    "v2:dfd46db0a9a2dc57",
    5,
    8
  ],
  "src/api.js#Store.get": [
    "v2:00fae1b650cca3bd",
    6,
    6
  ],
  "src/api.js#Store.put": [
    "v2:0976589e23b15898",
    7,
    7
  ],
  "src/api.js#api": [
    "v2:913cd5f326ed4853",
    10,
    12
  ],
  "src/api.js#api.list": [
    "v2:70680edfb45370aa",
    11,
    11
  ],
  "src/types.ts#Item": [
    "v2:3ea4bffd55dea45e",
    1,
    1
  ],
  "src/types.ts#Id": [
    "v2:5523ea48d53daf5f",
    2,
    2
  ],
  "src/types.ts#Color": [
    "v2:4c766777c8a9c8d9",
    3,
    3
  ],
  "src/types.ts#Util": [
    "v2:707f8d90b51b4766",
    4,
    4
  ],
  "src/types.ts#Util.f": [
    "v2:224a68b61da133a9",
    4,
    4
  ],
  "src/App.tsx#App": [
    "v2:a70df9213d097b88",
    1,
    3
  ],
  "app/service.py#LIMIT": [
    "v2:a5ea39047eefc794",
    1,
    1
  ],
  "app/service.py#Service": [
    "v2:07d87f66b18ef73d",
    3,
    5
  ],
  "app/service.py#Service.run": [
    "v2:f2ad0795f752a6e7",
    4,
    5
  ],
  "app/service.py#helper": [
    "v2:91cc2a74a3128fa8",
    7,
    9
  ],
  "x/rich.js#A": [
    "v2:caa071e40d2d4430",
    2,
    9
  ],
  "x/rich.js#A.#p": [
    "v2:4f56e715f88b1e2d",
    3,
    3
  ],
  "x/rich.js#A.s": [
    "v2:b703559d7f4b7b5a",
    4,
    5
  ],
  "x/rich.js#A.m": [
    "v2:a2217e26b7a98fd0",
    6,
    8
  ],
  "x/rich.js#f": [
    "v2:835f5e379c4a6e59",
    10,
    14
  ],
  "x/rich.js#f.g": [
    "v2:05e329a46538a165",
    11,
    11
  ],
  "x/rich.ts#B": [
    "v2:1b46c0563c48f715",
    1,
    5
  ],
  "x/rich.ts#B.x": [
    "v2:b4928efe00d0d7b4",
    2,
    2
  ],
  "x/rich.ts#B.v": [
    "v2:1f62b29579a9da4d",
    4,
    4
  ],
  "x/rich.ts#N.M": [
    "v2:17d29f89ae0b1b34",
    6,
    6
  ],
  "x/rich.ts#k": [
    "v2:c9ddaa382dcb483d",
    7,
    7
  ],
  "x/rich.py#C": [
    "v2:d29e6aaeeabd7b34",
    1,
    9
  ],
  "x/rich.py#C.a": [
    "v2:ecb6dd2fee33216d",
    5,
    5
  ],
  "x/rich.py#C.p": [
    "v2:83f3447a5ce6da6d",
    6,
    9
  ],
  "x/rich.py#top": [
    "v2:5a8231b75427decb",
    11,
    14
  ],
  "x/rich.py#top.inner": [
    "v2:c5b39e0ee5949139",
    12,
    13
  ]
};

const FILES = {
  "src/api.js": "v2:c450d01bd764b4d3",
  "src/types.ts": "v2:85ef44fb80261f52",
  "src/App.tsx": "v2:ac2e65a935e3a96e",
  "app/service.py": "v2:c26e092f8ebcd0c1",
  "README.md": "v2:1a8a2cb5db6432f9",
  "x/rich.js": "v2:60f04930e5861c98",
  "x/rich.ts": "v2:6ba95b85df57199b",
  "x/rich.py": "v2:b70df9e3663ff4cd",
  "x.go": "v2:3a3d046ea3374dff",
  "x.kt": "v2:bd1225804719e8a1"
};

const SOURCES_ALL = { ...SOURCES, ...EXTRA, 'x.go': GO, 'x.kt': KT };

test('every JS, TS, TSX and Python definition keeps its v2 hash and line range', async () => {
  const seen = {};
  for (const [p, text] of Object.entries(SOURCES_ALL)) {
    const g = grammarFor(p);
    if (!g || !['js', 'python'].includes(g.family)) continue;
    const tree = await parse(text, g);
    const marks = marksOf(tree, g.family);
    for (const d of definitions(tree, g.family)) seen[`${p}#${d.qname}`] = [bodyHash(normalizeDefinition(d, marks).lines), d.startLine, d.endLine];
    tree.delete();
  }
  assert.deepEqual(seen, SYMBOLS);
});

test('whole-file hashes, including files with no or a newer grammar (.go, .kt, .md), stay put', () => {
  const seen = {};
  for (const [p, text] of Object.entries(SOURCES_ALL)) seen[p] = bodyHash(fileBody(text, p).lines);
  assert.deepEqual(seen, FILES);
});
