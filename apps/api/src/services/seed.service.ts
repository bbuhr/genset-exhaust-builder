import { calculatePartGeometry } from '@genset/cad-core';
import {
  DEFAULT_APP_SETTINGS,
  type PartParameters,
  type TitleBlockData,
} from '@genset/contracts';
import type { RepositoriesBundle } from '../repositories/index.ts';

function nowIso(): string {
  return new Date().toISOString();
}

export async function ensureInitialSeedData(repos: RepositoriesBundle): Promise<void> {
  const hasSettings = await repos.settings.hasAppSettings();
  if (!hasSettings) {
    await repos.settings.saveAppSettings(DEFAULT_APP_SETTINGS);
  }

  const matCount = await repos.materials.countAll();
  if (matCount === 0) {
    await repos.materials.createMany([
      {
        code: 'FIX-M12-01',
        description: 'Parafuso sextavado M12 x 40',
        unit: 'UN',
        defaultNotes: 'Referência prancha técnica (configurável)',
      },
      {
        code: 'FIX-M12-02',
        description: 'Porca sextavada M12',
        unit: 'UN',
        defaultNotes: 'Referência prancha técnica (configurável)',
      },
      {
        code: 'FIX-M12-03',
        description: 'Arruela lisa M12',
        unit: 'UN',
        defaultNotes: 'Referência prancha técnica (configurável)',
      },
      {
        code: 'FIX-M12-04',
        description: 'Arruela de pressão M12',
        unit: 'UN',
        defaultNotes: 'Referência prancha técnica (configurável)',
      },
      {
        code: 'VED-GR-01',
        description: 'Junta grafitada',
        unit: 'UN',
        defaultNotes: 'Vedação de flange para linha de escape',
      },
    ]);
  }

  const presetCount = await repos.presets.countAll();
  if (presetCount === 0) {
    await repos.presets.createMany([
      {
        name: 'Raio Curto 95 mm (Editável)',
        nominalDiameterLabel: '3" (referência editável)',
        radiusMm: 95,
        notes: 'Compatível com cota de eixo 118 mm',
      },
      {
        name: 'Raio Médio 150 mm (Editável)',
        nominalDiameterLabel: '4" (referência editável)',
        radiusMm: 150,
        notes: 'Raio padrão editável pela engenharia',
      },
      {
        name: 'Raio Longo 200 mm (Editável)',
        nominalDiameterLabel: '5" (referência editável)',
        radiusMm: 200,
        notes: 'Raio longo editável pela engenharia',
      },
    ]);
  }

  const tplCount = await repos.templates.countAll();
  if (tplCount === 0) {
    await repos.templates.createMany([
      {
        name: 'Tubo Reto Flangeado 3200 mm',
        category: 'straight',
        description: 'Referência Teste 2: tubo reto com flanges nas duas extremidades',
        parameters: {
          category: 'straight',
          lengthMm: 3200,
          outerDiameterMm: null,
          startEnd: { endType: 'flange' },
          endEnd: { endType: 'flange' },
        },
      },
      {
        name: 'Tubo com Curva 90° (2650 x 118 mm)',
        category: 'bend',
        description: 'Referência Teste 2: perna 118 mm + curva 90° + trecho reto 2650 mm',
        parameters: {
          category: 'bend',
          outerDiameterMm: 76,
          entryLengthMm: 118,
          exitLengthMm: 2650,
          legDimensionMode: 'centerline_to_end',
          bendAngleDeg: 90,
          bendRadiusMm: 95,
          initialDirection: '-Z',
          bendDirection: '+X',
          startEnd: { endType: 'flange' },
          endEnd: { endType: 'flange' },
        },
      },
      {
        name: 'Tubo com Corte Diagonal 800 mm',
        category: 'diagonal_cut',
        description: 'Referência Teste 2: flange à esquerda e corte diagonal de 45° na extremidade',
        parameters: {
          category: 'diagonal_cut',
          lengthMm: 800,
          outerDiameterMm: null,
          cutEnd: 'end',
          diagonalCut: { angleDeg: 45, orientation: 'top', lengthReference: 'extreme_tip' },
          oppositeEnd: { endType: 'flange' },
        },
      },
    ]);
  }

  const projCount = await repos.projects.countAll();
  if (projCount === 0) {
    const ts = nowIso();
    const project = await repos.projects.create({
      code: 'REF-TESTE-02',
      name: 'Conjunto de Escapamento — Referência Teste 2',
      client: 'Projeto Modelo Editável',
      description:
        'Projeto inicial reproduzindo os casos de referência do documento Teste 2 (valores totalmente editáveis).',
      status: 'em_elaboracao',
      createdAt: ts,
      updatedAt: ts,
    });

    const seedParts: {
      partNumber: string;
      name: string;
      qty: number;
      params: PartParameters;
      notes: string;
    }[] = [
      {
        partNumber: 'PC-01',
        name: 'Conjunto Principal 3000 / 118 mm',
        qty: 1,
        params: {
          category: 'composite',
          outerDiameterMm: 76,
          inputMode: 'centerline_legs',
          initialDirection: '-Z',
          legs: [
            { direction: '-Z', lengthMm: 118, bendRadiusToNextMm: 95 },
            { direction: '+X', lengthMm: 3000, bendRadiusToNextMm: 95 },
            { direction: '-Y', lengthMm: 118 },
          ],
          steps: [],
          startEnd: {
            endType: 'flange',
            flange: {
              thicknessMm: 12,
              outerDiameterMm: 150,
              boltCount: 4,
              boltHoleDiameterMm: 14,
              boltCircleDiameterMm: 118,
              boltAngleOffsetDeg: 0,
            },
          },
          endEnd: {
            endType: 'flange',
            flange: {
              thicknessMm: 12,
              outerDiameterMm: 150,
              boltCount: 4,
              boltHoleDiameterMm: 14,
              boltCircleDiameterMm: 118,
              boltAngleOffsetDeg: 0,
            },
          },
        },
        notes: 'Vistas frontal e superior em 1º diedro conforme referência.',
      },
      {
        partNumber: 'PC-02',
        name: 'Tubo Curva 90° — 2650 / 118 mm',
        qty: 1,
        params: {
          category: 'bend',
          outerDiameterMm: 76,
          entryLengthMm: 118,
          exitLengthMm: 2650,
          legDimensionMode: 'centerline_to_end',
          bendAngleDeg: 90,
          bendRadiusMm: 95,
          initialDirection: '-Z',
          bendDirection: '+X',
          startEnd: { endType: 'flange' },
          endEnd: { endType: 'flange' },
        },
        notes: 'Cotas do centro de eixo até a face dos flanges.',
      },
      {
        partNumber: 'PC-03',
        name: 'Tubo Reto Flangeado 3200 mm',
        qty: 1,
        params: {
          category: 'straight',
          lengthMm: 3200,
          outerDiameterMm: null,
          startEnd: { endType: 'flange' },
          endEnd: { endType: 'flange' },
        },
        notes: 'Representação genérica sem diâmetro obrigatório.',
      },
      {
        partNumber: 'PC-04',
        name: 'Tubo Reto Flangeado 2650 mm',
        qty: 1,
        params: {
          category: 'straight',
          lengthMm: 2650,
          outerDiameterMm: null,
          startEnd: { endType: 'flange' },
          endEnd: { endType: 'flange' },
        },
        notes: '',
      },
      {
        partNumber: 'PC-05',
        name: 'Tubo Reto Flangeado 630 mm',
        qty: 1,
        params: {
          category: 'straight',
          lengthMm: 630,
          outerDiameterMm: null,
          startEnd: { endType: 'flange' },
          endEnd: { endType: 'flange' },
        },
        notes: '',
      },
      {
        partNumber: 'PC-06',
        name: 'Tubo Corte Diagonal 800 mm',
        qty: 1,
        params: {
          category: 'diagonal_cut',
          lengthMm: 800,
          outerDiameterMm: null,
          cutEnd: 'end',
          diagonalCut: { angleDeg: 45, orientation: 'top', lengthReference: 'extreme_tip' },
          oppositeEnd: { endType: 'flange' },
        },
        notes: 'Ponteira com corte diagonal de 45°.',
      },
    ];

    const createdParts = await repos.parts.createMany(
      seedParts.map((sp) => {
        const calc = calculatePartGeometry(sp.params);
        return {
          projectId: project.id,
          partNumber: sp.partNumber,
          name: sp.name,
          category: sp.params.category,
          quantity: sp.qty,
          parameters: sp.params,
          dimensionOffsets: {},
          geometrySummary: calc.geometry ? calc.geometry.summary : null,
          notes: sp.notes,
          createdAt: ts,
          updatedAt: ts,
        };
      }),
    );

    const titleBlock: TitleBlockData = {
      company: '',
      client: 'Projeto Modelo Editável',
      project: 'REF-TESTE-02',
      description: 'TUBULAÇÃO PARA SISTEMA DE ESCAPE',
      author: '',
      reviewer: '',
      date: ts.slice(0, 10),
      scale: 'AUTO',
      sheetNumber: '01/01',
      revision: '00',
    };

    await repos.sheets.create({
      projectId: project.id,
      name: 'Prancha 01 — Conjunto e Tubos',
      format: 'A3',
      orientation: 'landscape',
      partIds: createdParts.slice(0, 4).map((p) => p.id),
      includeBom: true,
      titleBlock,
      createdAt: ts,
      updatedAt: ts,
    });

    await repos.bom.createMany([
      {
        projectId: project.id,
        partId: null,
        code: 'FIX-M12-01',
        description: 'Parafuso sextavado M12 x 40',
        quantity: 24,
        unit: 'UN',
        notes: 'Informado pelo usuário',
      },
      {
        projectId: project.id,
        partId: null,
        code: 'FIX-M12-02',
        description: 'Porca sextavada M12',
        quantity: 24,
        unit: 'UN',
        notes: 'Informado pelo usuário',
      },
      {
        projectId: project.id,
        partId: null,
        code: 'FIX-M12-03',
        description: 'Arruela lisa M12',
        quantity: 48,
        unit: 'UN',
        notes: 'Informado pelo usuário',
      },
      {
        projectId: project.id,
        partId: null,
        code: 'FIX-M12-04',
        description: 'Arruela de pressão M12',
        quantity: 24,
        unit: 'UN',
        notes: 'Informado pelo usuário',
      },
      {
        projectId: project.id,
        partId: null,
        code: 'VED-GR-01',
        description: 'Junta grafitada',
        quantity: 6,
        unit: 'UN',
        notes: 'Informado pelo usuário',
      },
    ]);
  }
}
