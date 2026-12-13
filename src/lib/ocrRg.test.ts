import assert from 'node:assert/strict';
import test from 'node:test';
import { extractRgCandidates, extractRgFocusedText } from './ocrRg';

test('extracts AMBCHOP, AMBPRE, AMBTOR, and AMBMIX RGs while ignoring gas and voltage specs', () => {
  assert.equal(
    extractRgFocusedText('METALFRIO MOD VN50 GAS R290 65G 220V 60HZ AMBCHOP004521 150W 1.2A'),
    'AMBCHOP004521'
  );
  assert.equal(
    extractRgFocusedText('VOLTAGEM 127/220V R134A 120GR AMBPRE-00912 CLASSE 4'),
    'AMBPRE00912'
  );
  assert.equal(
    extractRgFocusedText('TENSAO 220V 50/60HZ AMBTOR 77412 REFRIGERANTE R600A'),
    'AMBTOR77412'
  );
  assert.equal(
    extractRgFocusedText('AMBMIX00188 POTENCIA 180W GAS R290 45G'),
    'AMBMIX00188'
  );
});

test('preserves dotted RGs like 2014.00.10 without stripping them as dates', () => {
  assert.equal(
    extractRgFocusedText('DATA 15/03/2024 GAS R134A 220V 60HZ 2014.00.10 180W'),
    '2014.00.10'
  );
  assert.equal(
    extractRgFocusedText('VOLTAGEM 127V 2019.01.0234 CARGA 55G'),
    '2019.01.0234'
  );
});

test('extracts long numeric RGs with check digit like 0000000000-0 cleanly', () => {
  assert.equal(
    extractRgFocusedText('MOD VN28 GAS R290 50G 220V 60HZ 0001815195 - 0 120W'),
    '0001815195-0'
  );
  assert.equal(
    extractRgFocusedText('R600A 127V 0000000000-0 IPX4'),
    '0000000000-0'
  );
});

test('returns empty string when plate contains only gas, voltage, power, and model noise', () => {
  assert.equal(
    extractRgFocusedText('METALFRIO MODELO VN50 GAS R290 65G 127/220V 50/60HZ 180W 1.4A IPX4 2024'),
    ''
  );
  assert.equal(
    extractRgFocusedText('REFRIGERANTE R134A CARGA 110GR VOLTAGEM 220V FREQUENCIA 60HZ'),
    ''
  );
});

test('cross-matches OCR confusion against known inventory RGs', () => {
  const res1 = extractRgCandidates('GAS R290 220V 000181519S-0', ['0001815195-0', 'AMBCHOP004521']);
  assert.equal(res1.best, '0001815195-0');
  assert.equal(res1.matchedKnown, true);
  assert.equal(res1.confidence, 'high');

  const res2 = extractRgCandidates('127V AMBCH0P004521 R600A', ['0001815195-0', 'AMBCHOP004521']);
  assert.equal(res2.best, 'AMBCHOP004521');
  assert.equal(res2.matchedKnown, true);
});
