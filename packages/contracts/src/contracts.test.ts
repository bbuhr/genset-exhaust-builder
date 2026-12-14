import assert from 'node:assert/strict';
import test from 'node:test';

import {
  COMPONENT_FAMILIES,
  DEFAULT_APP_SETTINGS,
  DEFAULT_DIMENSIONING_SETTINGS,
  DEFAULT_LAYERS,
  DEFAULT_REPRESENTATION_CONFIG,
} from './index.ts';

test('Contracts: famílias de componentes e configurações padrão estão consistentes e completas', () => {
  const familyIds = COMPONENT_FAMILIES.map((f) => f.id);
  assert.deepEqual(familyIds, ['straight', 'bend', 'offset', 'diagonal_cut', 'composite']);

  for (const layer of ['GEOMETRIA', 'COTAS', 'EIXOS', 'FLANGES', 'ANOTACOES', 'IDENTIFICACAO'] as const) {
    assert.ok(DEFAULT_LAYERS[layer], `Layer padrão ausente: ${layer}`);
    assert.ok(DEFAULT_LAYERS[layer].colorHex.startsWith('#'));
    assert.ok(DEFAULT_LAYERS[layer].lineWidthMm > 0);
  }

  assert.ok(DEFAULT_REPRESENTATION_CONFIG.genericPipeOuterDiameterMm > 0);
  assert.ok(DEFAULT_REPRESENTATION_CONFIG.genericFlangeThicknessMm > 0);
  assert.ok(DEFAULT_DIMENSIONING_SETTINGS.offsetStepMm > 0);
  assert.ok(DEFAULT_DIMENSIONING_SETTINGS.textHeightMm > 0);
  assert.equal(DEFAULT_APP_SETTINGS.defaultSheetFormat, 'A3');
});
