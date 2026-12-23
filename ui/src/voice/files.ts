// Written by scripts/voice-files.mjs: do not edit by hand.
// The SHA-256 of each part of 16777216 bytes of every file, at the pinned revision.

export const PART = 16777216;

export const FILES = {
  parakeet: {
    repo: 'ysdede/parakeet-tdt-0.6b-v3-onnx',
    revision: 'e5356bf6e24bdb7a269536b0e9e7869bc034b893',
    files: [
      {
        name: 'encoder-model.int8.onnx',
        bytes: 652183999,
        parts: [
          '44499194fefdf7afff1ca202802c9347ac4bdc3a0291fbc72110a62b8136be2b',
          'be8f259f79675dea1c7b3afa47408d772a83583e0db0505ff0802358e8294bdc',
          '033a9fbb1927e0966903f34f7c7c2c3adb3b4239b0fa20aaefef15d18aea1673',
          '3b1b8e7309a7ea149c72dbf92ceedb2705288901d2d6898174879ad1227835d6',
          '0202b60c825aa0ae929e16862f0611129250929566f97768e07038e8f316b026',
          '03a30078944341cab3486ef40d736577c083d37ec671cca472a904aefea47b60',
          '77e5082b10656903c5cea7e6e4139698f39fd74b521ebbe8cc2da9c28f001bff',
          'adc54f406520aab05729184dad34a242a66c6bc3690849a349ac6d207bb7e997',
          'c647d2b9a4bad3ac2b055ee3aa6c659cd3ef255ee2924ad1889148ec736d88b2',
          'dc3daaf09911855b3920d591c268233f1cdd70767c0ae876edf5f797b345ae21',
          '8f46633daa28c26ce698b385d1f688c2cf825f5674526843f76a037a8e5c41be',
          'f9de0d07cc736173b87463736629c6e9c454869826c9a3a2e5abce65e39ca173',
          'd0b55e989a9d9594ce4fd251a714fbcbbaa861a8787a8b0ff04ae8e64287cad6',
          '992cf918f70776ff44fbb5eebcd9422e4dabf535c9adbb135f44fa2e1e5879f4',
          '7db20d3ca0ada8c12259b04ee28f35bb19e8b69678d6d6110bebaa82c0064150',
          '5246a2848dce013e8638d2fe3ac36033dc974246c916d5935d69d74bca75b6ad',
          '20cb1fe141679607c475f1c491fa0825ed338cc957b1816f2ea08a9c54432b4c',
          '9d9ea19b368d91d364c8b0b9d9461c3f3d7fa99d52d2f55f091af3a780eb68b2',
          '4526cf0e0c18193c9ecae6137d364a1e5186e60b99864773bee5d49179a8d3f8',
          '75b9e47828b0ddccc035e2fa977ebfb04ad14c28c81502caad824df05e725cd8',
          '44b3c1c7247789897b2dc784bafcfb6bed66281294f97d1a9209c54246f653de',
          '0e30561bf586eae61bf1b69295d6da4fa4f8bb5b2d74453ed4f892702633f412',
          'ba81d87e22556924d222ba56ca2a838d0dd84f1058c18c5f07b549d67ec2bf22',
          '27baf12f67968e0eb5c0aa6414c265cb30616f129c4fa301b72cd4eeb1f5ce93',
          '061b81802f785ea7832954042c0e90b9415f9b0747856388080d79404f9c3f22',
          '30cbf9551fca69a5c10276f4dd28b3c195a70397b312f874a791afe008e96753',
          'af34d673bed42d750621455fef704bec98b056f4d679dc7d34a26b92127995f0',
          '4ebac48cecf94d7ee559b166eda70b785b6110fc5cfc413303c7a16841090d74',
          '2518ea7299b9c0bdcf45fc7f019100293419a3a467150e10a9132fbf0939fc5a',
          'ac8e5b708b9cc15757783b155f55ee74dce7855bdb3d346de2e70cd2c55f3c00',
          '89c74340746dc48c3f07b47b102825444edbd75d3b6712b6911d76f4101f711d',
          'b927a1e930fc5845de43fc683e25c6459aa57e5d8782ad85982a13d42ecbf790',
          '702bfbba1368173d84943f333986d24e10d22dcbf0ac74208eb9c505dfec6cbe',
          'e5746724af062b7c8217b7eaaa298f934fcc0faf7fdf812e31bd95024cd1f8e1',
          '234b26e6feabfc9aa2b18f3f13bbee16ccccd22169c99466bdb22d5046359731',
          'ed4cde0932c97b6ab62198056b99606997d3e374101ddadbb2ebec185492ab72',
          'a507865762a8b252d66c4d15858433972baf14db15bcd739ff0abdbec25520fb',
          '2ec7ee3615b6dfcc65834798f4dd4d93d0b51185cd5df889517c20af846bd1ee',
          '655bb0f773cbe6a4277176c09ac3aa65ea2c9a641a630c5286a4d78c8410d70d',
        ],
      },
      {
        name: 'decoder_joint-model.int8.onnx',
        bytes: 18202004,
        parts: [
          '51fd723a00cc97af6624a6b7aa6b2c2a3e564e88bfdcf99f449cf03bdb112364',
          '97e7e823710d94d0b3d047ed64f75f92c4c1eb388c2df5119a514d5773e09d6e',
        ],
      },
      {
        name: 'vocab.txt',
        bytes: 102132,
        parts: ['ba8e4007c65f4bb4358ffe2ecc13d9ccc7a10351151065242b5c3a943e685742'],
      },
    ],
  },
  whisper: {
    repo: 'onnx-community/whisper-base',
    revision: '27a07b4b52b3a4c5886134bb4320e93e1a4bbc7c',
    files: [
      {
        name: 'onnx/encoder_model_quantized.onnx',
        bytes: 23201314,
        parts: [
          '0a33f66fae6ee55c6d8835457490483e7fffa053fc07c668275272dc472d0fb9',
          '467d664631f7d5abe30b7ab1c7f42c9e72689645dba255152f3a744fff4a203e',
        ],
      },
      {
        name: 'onnx/decoder_model_merged_quantized.onnx',
        bytes: 53693315,
        parts: [
          'b97116eaebbc573445203a0025f01224aa1d0570dfd5008edc0e050d3dd981df',
          'ada962b37aafc6b2b3c6ce56f376c71bcbd7d7e8ed5fcf07794c2d0cf8d436ca',
          '47c3003bf6d4a3700d85aadf6d3ad7b04c67448937f1fcde3e9ea9be982d97da',
          '1a342f344e46345e147f49a98777580f53d1ec6c2963153c127f398a469b7bde',
        ],
      },
      {
        name: 'vocab.json',
        bytes: 1036584,
        parts: ['50d6a919f0a0601d56a04eb583c780d18553aa388254ba3158eb6a00f13e2c1a'],
      },
      {
        name: 'generation_config.json',
        bytes: 3832,
        parts: ['61070cf8de25b1e9256e8e102ded49d8d24a8369ed36ef84fdf21549e68125a0'],
      },
    ],
  },
} as const;
