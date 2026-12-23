# Third-party notices

Otea is licensed under the AGPL-3.0 (see [LICENSE](LICENSE)). The web app and the desktop app also carry the third-party fonts, the dictation runtime and the diagram library below. Each one keeps its own license, which is reproduced here.

The fonts come from npm, through [Fontsource](https://fontsource.org), and are not committed to this repository. The web app loads them in `ui/src/main.tsx`. The desktop app embeds Schibsted Grotesk in the window it shows while the installer runs (`desktop/src/main.ts`), and copies all three into its project picker (`desktop/build.mjs`).

The npm packages Otea is built from carry their own license files in their packages; see `package.json` and `desktop/package.json`. The published CLI bundles those packages into `dist/cli`, with each one's license in `dist/cli/THIRD_PARTY_LICENSES.txt`. That file also has the license of each library that `@modelcontextprotocol/server` carries inside its own files (ajv, ajv-formats, content-type, fast-deep-equal, fast-uri, json-schema-traverse), kept in `scripts/bundled-licenses/`; the build fails when a package it bundles has no license text.

## Dictation: the runtime the web app carries

Dictation runs its speech models on the person's computer (`otea serve`), or in the browser of a device that asks for it. The web app (and so the npm package and the desktop app) carries, for both:

| Component | What Otea ships | npm package | Upstream source | License |
|---|---|---|---|---|
| ONNX Runtime Web | the WebAssembly runtime and its loader | `onnxruntime-web` 1.24.1 | <https://github.com/microsoft/onnxruntime> | MIT |
| parakeet.js | Parakeet's features, decoding and vocabulary, bundled | `parakeet.js` 1.4.4 | <https://github.com/ysdede/parakeet.js> | MIT |

- **ONNX Runtime:** Copyright (c) Microsoft Corporation. The runtime carries third-party code of its own, listed in <https://github.com/microsoft/onnxruntime/blob/v1.24.1/ThirdPartyNotices.txt>.
- **parakeet.js:** Copyright (c) 2025 Yunus Seyhan Dede

Both are under the MIT License:

```text
Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## Diagrams in the assistant's answers

The web app (and so the npm package and the desktop app) draws the diagrams of an answer with:

| Component | What Otea ships | npm package | Upstream source | License |
|---|---|---|---|---|
| Mermaid | the library, bundled, read only when an answer has a diagram | `mermaid` 11.17.2 | <https://github.com/mermaid-js/mermaid> | MIT |

- **Mermaid:** Copyright (c) 2014 - 2022 Knut Sveidqvist. Under the MIT License, as above.
- What it brings is under MIT, ISC, BSD, Apache-2.0 or the Unlicense; DOMPurify, offered under MPL-2.0 or Apache-2.0, is taken under Apache-2.0. A test fails when a package under a copyleft license comes in with it (`ui/src/views/hablar/diagram-licenses.test.ts`).

## Dictation: the speech models

Otea does not carry or redistribute any model. When a person accepts, their own computer (or their own browser) downloads one from Hugging Face, at a pinned revision.

| Model | Downloaded from | License | Credit |
|---|---|---|---|
| Parakeet TDT 0.6B v3 (default) | [`ysdede/parakeet-tdt-0.6b-v3-onnx`](https://huggingface.co/ysdede/parakeet-tdt-0.6b-v3-onnx), the int8 ONNX export of [`nvidia/parakeet-tdt-0.6b-v3`](https://huggingface.co/nvidia/parakeet-tdt-0.6b-v3) (through [`istupakov/parakeet-tdt-0.6b-v3-onnx`](https://huggingface.co/istupakov/parakeet-tdt-0.6b-v3-onnx)) | [CC-BY-4.0](https://creativecommons.org/licenses/by/4.0/legalcode) | NVIDIA Corporation; converted to ONNX and quantized to int8 by others (changes to the original) |
| Whisper base (light) | [`onnx-community/whisper-base`](https://huggingface.co/onnx-community/whisper-base), the ONNX export of [`openai/whisper-base`](https://huggingface.co/openai/whisper-base) | [MIT](https://github.com/openai/whisper/blob/main/LICENSE) from OpenAI for Whisper's code and weights; the Hugging Face pages of both repositories say Apache-2.0 | OpenAI |

About Parakeet's license: NVIDIA publishes these weights on Hugging Face with "GOVERNING TERMS: Use of this model is governed by the [CC-BY-4.0](https://creativecommons.org/licenses/by/4.0/legalcode.en) license", and has since their first release, and that is the copy the download derives from. NVIDIA's API catalogue page for the same model (<https://build.nvidia.com/nvidia/parakeet-tdt-0_6b>) instead names the [NVIDIA Open Model License](https://www.nvidia.com/en-us/agreements/enterprise-software/nvidia-open-model-license/) for the model as served there; NVIDIA does not explain the difference. Both permit commercial use.

## Fonts

| Font | Files Otea uses | npm package | Upstream source | License |
|---|---|---|---|---|
| Newsreader | variable, optical size, normal and italic | [`@fontsource-variable/newsreader`](https://fontsource.org/fonts/newsreader) 5.3.0 | <https://github.com/productiontype/Newsreader> | OFL-1.1 |
| Schibsted Grotesk | variable, weight, normal | [`@fontsource-variable/schibsted-grotesk`](https://fontsource.org/fonts/schibsted-grotesk) 5.3.0 | <https://github.com/schibsted/schibsted-grotesk> | OFL-1.1 |
| DM Mono | 400 and 500, normal | [`@fontsource/dm-mono`](https://fontsource.org/fonts/dm-mono) 5.3.0 | <https://github.com/googlefonts/dm-mono> | OFL-1.1 |

### Copyright notices

- **Newsreader:** Copyright 2020 The Newsreader Project Authors (http://github.com/productiontype/Newsreader)
- **Schibsted Grotesk:** Copyright 2023 The Schibsted-Grotesk Project Authors (https://github.com/schibsted/schibsted-grotesk)
- **DM Mono:** Copyright 2020 The DM Mono Project Authors (https://www.github.com/googlefonts/dm-mono)

Each font is licensed under the SIL Open Font License, Version 1.1. The license is copied below, and is also available with a FAQ at: http://scripts.sil.org/OFL

### SIL Open Font License, Version 1.1

```text
-----------------------------------------------------------
SIL OPEN FONT LICENSE Version 1.1 - 26 February 2007
-----------------------------------------------------------

PREAMBLE
The goals of the Open Font License (OFL) are to stimulate worldwide
development of collaborative font projects, to support the font creation
efforts of academic and linguistic communities, and to provide a free and
open framework in which fonts may be shared and improved in partnership
with others.

The OFL allows the licensed fonts to be used, studied, modified and
redistributed freely as long as they are not sold by themselves. The
fonts, including any derivative works, can be bundled, embedded,
redistributed and/or sold with any software provided that any reserved
names are not used by derivative works. The fonts and derivatives,
however, cannot be released under any other type of license. The
requirement for fonts to remain under this license does not apply
to any document created using the fonts or their derivatives.

DEFINITIONS
"Font Software" refers to the set of files released by the Copyright
Holder(s) under this license and clearly marked as such. This may
include source files, build scripts and documentation.

"Reserved Font Name" refers to any names specified as such after the
copyright statement(s).

"Original Version" refers to the collection of Font Software components as
distributed by the Copyright Holder(s).

"Modified Version" refers to any derivative made by adding to, deleting,
or substituting -- in part or in whole -- any of the components of the
Original Version, by changing formats or by porting the Font Software to a
new environment.

"Author" refers to any designer, engineer, programmer, technical
writer or other person who contributed to the Font Software.

PERMISSION & CONDITIONS
Permission is hereby granted, free of charge, to any person obtaining
a copy of the Font Software, to use, study, copy, merge, embed, modify,
redistribute, and sell modified and unmodified copies of the Font
Software, subject to the following conditions:

1) Neither the Font Software nor any of its individual components,
in Original or Modified Versions, may be sold by itself.

2) Original or Modified Versions of the Font Software may be bundled,
redistributed and/or sold with any software, provided that each copy
contains the above copyright notice and this license. These can be
included either as stand-alone text files, human-readable headers or
in the appropriate machine-readable metadata fields within text or
binary files as long as those fields can be easily viewed by the user.

3) No Modified Version of the Font Software may use the Reserved Font
Name(s) unless explicit written permission is granted by the corresponding
Copyright Holder. This restriction only applies to the primary font name as
presented to the users.

4) The name(s) of the Copyright Holder(s) or the Author(s) of the Font
Software shall not be used to promote, endorse or advertise any
Modified Version, except to acknowledge the contribution(s) of the
Copyright Holder(s) and the Author(s) or with their explicit written
permission.

5) The Font Software, modified or unmodified, in part or in whole,
must be distributed entirely under this license, and must not be
distributed under any other license. The requirement for fonts to
remain under this license does not apply to any document created
using the Font Software.

TERMINATION
This license becomes null and void if any of the above conditions are
not met.

DISCLAIMER
THE FONT SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND,
EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO ANY WARRANTIES OF
MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT
OF COPYRIGHT, PATENT, TRADEMARK, OR OTHER RIGHT. IN NO EVENT SHALL THE
COPYRIGHT HOLDER BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY,
INCLUDING ANY GENERAL, SPECIAL, INDIRECT, INCIDENTAL, OR CONSEQUENTIAL
DAMAGES, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING
FROM, OUT OF THE USE OR INABILITY TO USE THE FONT SOFTWARE OR FROM
OTHER DEALINGS IN THE FONT SOFTWARE.
```
