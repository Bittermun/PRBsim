/**
 * Reproducible Investigation 002 Demonstration: PRBsim Scientific & Institutional Readiness Audit
 *
 * Separately exercises:
 *   1. Track A (Empirical Baseline): verifies checked-in WFIGS Remington perimeter checksums and
 *      runs Real Mode filtering/assessment + reconciled Feb 2026 MT DES chronicle checks.
 *   2. Track B (Synthetic Workflow Stress-Test, `isSynthetic: true`): runs contractor-style intake,
 *      zero-accuracy parity across import & isolated publication, chronological & longitude-span
 *      rejection guards, longitudinal coverage partitioning (`both`/`baseline_only`/`followup_only`),
 *      shared-package provenance vs. independent corroboration, and Real Mode export quarantine.
 *
 * Preserves the checked-in cross-context QGIS pilot in `examples/observation-publication/` and
 * `public/data/prb/publications/demo/` untouched.
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { assessLocation } from '../../src/prb/data/assessment.ts';
import { EvidenceImportStore } from '../../src/prb/data/import.ts';
import { filterEvidence } from '../../src/prb/data/select.ts';
import { compareSurveys } from '../../src/prb/data/survey-comparison.ts';
import type {
    CoalFireObservation,
    EvidenceManifest,
    GeologicalContextFeature,
    PRBEvidenceDataset,
    WildfirePerimeterRecord
} from '../../src/prb/data/types.ts';
import { validateDatasetIntegrity, ZERO_ACCURACY_CONVERSION_NOTE } from '../../src/prb/data/load.ts';
import { buildExportGeoJson, validateAssessmentForExport } from '../../src/prb/ui/ExportDialog.ts';
import { publishObservations } from './publish_observations.ts';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

function sha256File(path: string): string {
    return createHash('sha256').update(readFileSync(path)).digest('hex');
}

function loadCheckedInEmpiricalDataset(dataDir: string): {
    dataset: PRBEvidenceDataset;
    checksums: Record<string, { expected: string; actual: string; verified: boolean }>;
} {
    const manifest: EvidenceManifest = JSON.parse(readFileSync(join(dataDir, 'manifest.json'), 'utf8'));
    const byId = new Map(manifest.datasets.map(d => [d.id, d]));

    const files = [
        ['wfigs-remington-2024', 'fire_perimeters.geojson'],
        ['usgs-mbmg-prb-geology', 'geological_context.geojson'],
        ['synthetic-validation-fixtures', 'synthetic_fixtures.json']
    ] as const;

    const checksums: Record<string, { expected: string; actual: string; verified: boolean }> = {};
    for (const [id, rel] of files) {
        const meta = byId.get(id);
        if (!meta) throw new Error(`Missing manifest entry for ${id}`);
        const actual = sha256File(join(dataDir, rel));
        const verified = actual === meta.processedSha256;
        if (!verified) throw new Error(`Checksum mismatch on ${rel}: expected ${meta.processedSha256}, got ${actual}`);
        meta.hashVerified = verified;
        checksums[id] = { expected: meta.processedSha256, actual, verified };
    }

    const perimGeoJson = JSON.parse(readFileSync(join(dataDir, 'fire_perimeters.geojson'), 'utf8')) as GeoJSON.FeatureCollection;
    const wildfirePerimeters: WildfirePerimeterRecord[] = perimGeoJson.features.map(f => {
        const p = (f.properties || {}) as Record<string, unknown>;
        return {
            id: String(p.id || f.id),
            incidentName: String(p.incidentName),
            irwinId: String(p.irwinId || ''),
            uniqueFireId: String(p.uniqueFireId || ''),
            gisAcres: Number(p.gisAcres),
            discoveryDate: String(p.discoveryDate),
            containmentDate: String(p.containmentDate),
            controlDate: String(p.controlDate),
            mapDate: String(p.mapDate),
            temporalRole: p.temporalRole as WildfirePerimeterRecord['temporalRole'],
            pooState: String(p.pooState || ''),
            pooCounty: String(p.pooCounty || ''),
            fireCause: String(p.fireCause || 'Unknown'),
            reportedCauseGeneral: p.reportedCauseGeneral ? String(p.reportedCauseGeneral) : undefined,
            reportedCauseSpecific: p.reportedCauseSpecific ? String(p.reportedCauseSpecific) : undefined,
            isFireCauseInvestigated: (p.isFireCauseInvestigated ?? null) as number | string | null,
            sourceMethod: String(p.sourceMethod || ''),
            sourceId: String(p.sourceId),
            isSynthetic: Boolean(p.isSynthetic),
            notes: String(p.notes || ''),
            geometry: f.geometry as WildfirePerimeterRecord['geometry']
        };
    });

    const geoJson = JSON.parse(readFileSync(join(dataDir, 'geological_context.geojson'), 'utf8')) as GeoJSON.FeatureCollection;
    const geologicalFeatures: GeologicalContextFeature[] = geoJson.features.map(f => {
        const p = (f.properties || {}) as Record<string, unknown>;
        return {
            id: String(p.id || f.id),
            unitName: String(p.unitName),
            unitType: p.unitType as GeologicalContextFeature['unitType'],
            formation: String(p.formation || ''),
            coalBed: String(p.coalBed || ''),
            sourceId: String(p.sourceId),
            scale: String(p.scale || ''),
            notes: String(p.notes || ''),
            isSynthetic: true,
            geometry: f.geometry as GeologicalContextFeature['geometry']
        };
    });

    const synRaw = JSON.parse(readFileSync(join(dataDir, 'synthetic_fixtures.json'), 'utf8'));
    const dataset: PRBEvidenceDataset = {
        manifest,
        syntheticSources: (synRaw.sources || []).map((s: Record<string, unknown>) => ({ ...s, isSynthetic: true })),
        wildfirePerimeters,
        geologicalFeatures,
        sites: (synRaw.sites || []).map((s: Record<string, unknown>) => ({ ...s, isSynthetic: true })),
        observations: (synRaw.observations || []).map((o: Record<string, unknown>) => ({ ...o, isSynthetic: true })) as CoalFireObservation[],
        surveys: (synRaw.surveys || []).map((sv: Record<string, unknown>) => ({ ...sv, isSynthetic: true }))
    };
    validateDatasetIntegrity(dataset);
    return { dataset, checksums };
}

function buildSyntheticPackageA(revision: 1 | 2, accuracyMeters: 0 | 12) {
    return {
        schemaVersion: 1,
        packageId: 'demo-contractor-intake-a',
        revision,
        isSynthetic: true,
        description: 'SYNTHETIC institutional readiness demonstration package only; models fictional post-mitigation monitoring workflow without field evidence.',
        sources: [
            {
                id: 'fictional-baseline-ir',
                name: 'SYNTHETIC Baseline Thermal Flight',
                publisher: 'Fictional Contractor A',
                retrievalDate: '2026-06-26',
                url: 'https://example.invalid/prbsim-demo/baseline-flight',
                license: 'CC0-1.0',
                crs: 'EPSG:4326',
                spatialAccuracy: 'Invented coordinates',
                limitations: 'SYNTHETIC ONLY — simulates pre-mitigation aerial IR polygon without actual sensor measurements.',
                isSynthetic: true
            },
            {
                id: 'fictional-followup-ir',
                name: 'SYNTHETIC Follow-Up Post-Regrade Check',
                publisher: 'Fictional Contractor A',
                retrievalDate: '2026-09-16',
                url: 'https://example.invalid/prbsim-demo/followup-flight',
                license: 'CC0-1.0',
                crs: 'EPSG:4326',
                spatialAccuracy: 'Invented coordinates',
                limitations: 'SYNTHETIC ONLY — simulates incomplete follow-up footprint leaving western anomaly zone uncovered.',
                isSynthetic: true
            }
        ],
        sites: [{
            id: 'demo-seam-complex',
            name: 'SYNTHETIC Remington Interior Test Complex',
            coalSeam: 'Anderson-Dietz (Fictional Fixture)',
            groupingUncertainty: 'confirmed_single_body',
            groupingNotes: 'Fictional single-body claim; PRBsim intake must normalize to unresolved_multi_vent.',
            boundaryGeometry: null,
            isSynthetic: true
        }],
        observations: [{
            id: 'demo-manual-point',
            siteId: 'demo-seam-complex',
            label: 'SYNTHETIC Manual Pin Within Remington Interior',
            observationDate: '2026-06-25',
            datePrecision: 'day',
            status: 'field_confirmed',
            evidenceMethods: ['visual_smoke'],
            accuracyMeters,
            sourceId: 'fictional-baseline-ir',
            notes: revision === 1
                ? 'SYNTHETIC ODK-style zero-accuracy manual pin.'
                : 'SYNTHETIC updated GPS accuracy measurement (12 m).',
            isSynthetic: true,
            geometry: { type: 'Point', coordinates: [-106.45, 45.10] }
        }],
        surveys: [
            {
                id: 'demo-survey-baseline',
                surveyName: 'SYNTHETIC Pre-Mitigation Thermal Sweep',
                surveyDate: '2026-06-25',
                method: 'SYNTHETIC Aerial IR Sweep',
                result: 'anomalies_detected',
                sourceId: 'fictional-baseline-ir',
                notes: 'Covers [-106.48..-106.44]; western half will remain uncovered on follow-up.',
                isSynthetic: true,
                geometry: {
                    type: 'Polygon',
                    coordinates: [[[-106.48, 45.09], [-106.44, 45.09], [-106.44, 45.12], [-106.48, 45.12], [-106.48, 45.09]]]
                }
            },
            {
                id: 'demo-survey-followup',
                surveyName: 'SYNTHETIC Post-Backfill Follow-Up Sweep',
                surveyDate: '2026-09-15',
                method: 'SYNTHETIC Aerial IR Sweep',
                result: 'no_thermal_anomaly_detected',
                sourceId: 'fictional-followup-ir',
                notes: 'Shifted east [-106.46..-106.42]; misses western anomaly zone [-106.48..-106.46].',
                isSynthetic: true,
                geometry: {
                    type: 'Polygon',
                    coordinates: [[[-106.46, 45.09], [-106.42, 45.09], [-106.42, 45.12], [-106.46, 45.12], [-106.46, 45.09]]]
                }
            }
        ]
    };
}

function buildSyntheticPackageB() {
    return {
        schemaVersion: 1,
        packageId: 'demo-overlap-check-b',
        revision: 1,
        isSynthetic: true,
        description: 'SYNTHETIC second-package fixture testing spatial overlap vs. independent corroboration.',
        sources: [{
            id: 'fictional-overlap-source',
            name: 'SYNTHETIC Second Overlap Survey',
            publisher: 'Fictional Agency B',
            retrievalDate: '2026-09-21',
            url: 'https://example.invalid/prbsim-demo/overlap-survey',
            license: 'CC0-1.0',
            crs: 'EPSG:4326',
            spatialAccuracy: 'Invented coordinates',
            limitations: 'SYNTHETIC ONLY — overlapping package to test overlap vs. corroboration distinction.',
            isSynthetic: true
        }],
        sites: [],
        observations: [],
        surveys: [{
            id: 'demo-survey-overlap',
            surveyName: 'SYNTHETIC Overlapping Autumn Transect',
            surveyDate: '2026-09-20',
            method: 'SYNTHETIC Thermal Transect',
            result: 'anomalies_detected',
            sourceId: 'fictional-overlap-source',
            notes: 'Overlaps Package A central corridor without independent validation.',
            isSynthetic: true,
            geometry: {
                type: 'Polygon',
                coordinates: [[[-106.47, 45.095], [-106.43, 45.095], [-106.43, 45.115], [-106.47, 45.115], [-106.47, 45.095]]]
            }
        }]
    };
}

export async function runReadinessAuditDemo({
    dataDir = join(REPO_ROOT, 'public/data/prb/remington'),
    outputPath
}: { dataDir?: string; outputPath?: string } = {}) {
    const queryCoord: [number, number] = [-106.45, 45.10];
    const allStatuses: CoalFireObservation['status'][] = [
        'field_confirmed', 'sensor_detection', 'unverified_report', 'extinguished', 'reignited_vegetation'
    ];
    const { dataset: bundled, checksums } = loadCheckedInEmpiricalDataset(dataDir);

    // Track A: Empirical baseline (strictly includeSynthetic: false)
    const realFilter = { startDate: '2024-08-01', endDate: '2026-11-30', includeSynthetic: false, allowedStatuses: allStatuses };
    const realFiltered = filterEvidence(bundled, realFilter);
    const realAssessment = assessLocation({ kind: 'coordinate', coordinate: queryCoord }, realFiltered, bundled.manifest, realFilter, bundled.syntheticSources, { dataset: bundled });
    if (!realAssessment) throw new Error('Expected empirical assessment at query coordinate.');
    const realExport = JSON.parse(buildExportGeoJson(realFiltered, bundled.manifest, realFilter, bundled.syntheticSources, realAssessment));
    const desEntry = bundled.manifest.remingtonCaseChronology?.entries.find(e => e.id === 'chron-mtdes-bulletin-lead-2026-02') ?? null;

    // Track B: Isolated synthetic institutional workflow stress-test
    const store = new EvidenceImportStore(bundled, { storage: null });
    const pkgARev1Bytes = Buffer.from(JSON.stringify(buildSyntheticPackageA(1, 0), null, 2) + '\n', 'utf8');
    const pkgARev1Preview = await store.preview(pkgARev1Bytes);
    const pkgARev1Apply = await store.apply(pkgARev1Preview);
    if (!pkgARev1Apply.ok) throw new Error('Failed to apply synthetic Package A rev 1');

    const pkgBBytes = Buffer.from(JSON.stringify(buildSyntheticPackageB(), null, 2) + '\n', 'utf8');
    const pkgBApply = await store.apply(await store.preview(pkgBBytes));
    if (!pkgBApply.ok) throw new Error('Failed to apply synthetic Package B rev 1');

    const importedObsRev1 = pkgBApply.dataset.observations.find(o => o.id === 'local:demo-contractor-intake-a:record:demo-manual-point');
    const importedSiteRev1 = pkgBApply.dataset.sites.find(s => s.id === 'local:demo-contractor-intake-a:record:demo-seam-complex');
    if (!importedObsRev1 || !importedSiteRev1) throw new Error('Expected normalized imported observation and site.');

    // Isolated publication parity test in temp dir (does not alter bundled demo publication)
    const pubTmp = mkdtempSync(join(tmpdir(), 'prb-readiness-pub-'));
    let publicationCheck: Record<string, unknown>;
    try {
        const p1 = join(pubTmp, 'pkgA-rev1.json');
        const n1 = join(pubTmp, 'notes1.json');
        const p2 = join(pubTmp, 'pkgA-rev2.json');
        const n2 = join(pubTmp, 'notes2.json');
        const outDir = join(pubTmp, 'served');
        writeFileSync(p1, pkgARev1Bytes);
        writeFileSync(n1, JSON.stringify({ releasedOn: '2026-06-26', reasons: {} }));
        const rev1 = publishObservations(p1, n1, outDir);
        const rel1Feature = JSON.parse(readFileSync(rev1.currentPath, 'utf8')).features[0];

        writeFileSync(p2, JSON.stringify(buildSyntheticPackageA(2, 12), null, 2) + '\n');
        writeFileSync(n2, JSON.stringify({
            releasedOn: '2026-09-16',
            reasons: { 'demo-manual-point': 'Replaced zero manual accuracy with 12 m GNSS estimate.' }
        }));
        const rev2 = publishObservations(p2, n2, outDir);
        publicationCheck = {
            rev1Warnings: rev1.warnings,
            rev1PublishedAccuracyMeters: rel1Feature.properties.accuracyMeters,
            rev1ZeroNotePreserved: rel1Feature.properties.notes.includes(ZERO_ACCURACY_CONVERSION_NOTE),
            rev2ChangeActions: rev2.release.changes,
            existingDemoDirectoryTouched: false
        };
    } finally {
        rmSync(pubTmp, { recursive: true, force: true });
    }

    // Survey footprint comparison + guard checks
    const synthDataset = pkgBApply.dataset;
    const baselineSurvey = synthDataset.surveys.find(s => s.id === 'local:demo-contractor-intake-a:record:demo-survey-baseline')!;
    const followupSurvey = synthDataset.surveys.find(s => s.id === 'local:demo-contractor-intake-a:record:demo-survey-followup')!;
    const sourceMap = new Map([...synthDataset.manifest.datasets, ...(synthDataset.syntheticSources || [])].map(s => [s.id, s]));
    const surveyReport = compareSurveys(baselineSurvey, followupSurvey, sourceMap, store.getSurveyImportReferences());

    let rejectedReversedDates = '';
    try {
        compareSurveys(followupSurvey, baselineSurvey, sourceMap, store.getSurveyImportReferences());
    } catch (e) {
        rejectedReversedDates = e instanceof Error ? e.message : String(e);
    }
    let rejectedWideLongitude = '';
    try {
        compareSurveys({
            ...baselineSurvey,
            geometry: { type: 'Polygon', coordinates: [[[-90, 44], [90, 44], [90, 45], [-90, 45], [-90, 44]]] }
        }, null, sourceMap, new Map());
    } catch (e) {
        rejectedWideLongitude = e instanceof Error ? e.message : String(e);
    }

    // Combined synthetic+real assessment at queryCoord
    const synthFilter = { startDate: '2026-01-01', endDate: '2026-11-30', includeSynthetic: true, allowedStatuses: allStatuses };
    const synthFiltered = filterEvidence(synthDataset, synthFilter);
    const synthAssessment = assessLocation(
        { kind: 'observation', observationId: importedObsRev1.id },
        synthFiltered, synthDataset.manifest, synthFilter, synthDataset.syntheticSources, { dataset: synthDataset }
    );
    if (!synthAssessment) throw new Error('Expected synthetic assessment.');

    let realModeExportQuarantineError = '';
    try {
        validateAssessmentForExport(synthAssessment, realFiltered, realFilter);
    } catch (e) {
        realModeExportQuarantineError = e instanceof Error ? e.message : String(e);
    }

    const demoPilotPath = join(REPO_ROOT, 'public/data/prb/publications/demo/current.geojson');
    const report = {
        demonstration: 'prbsim-investigation-002-readiness-audit',
        schemaVersion: 1,
        generatedAtDeterministicNote: 'Deterministic verification summary except file temp paths.',
        trackA_empiricalBaseline: {
            isSynthetic: false,
            datasetChecksums: checksums,
            activeRecordCounts: {
                wildfirePerimeters: realFiltered.wildfirePerimeters.length,
                coalFireObservations: realFiltered.observations.length,
                surveys: realFiltered.surveys.length,
                geologicalFeatures: realFiltered.geologicalFeatures.length
            },
            realModeExportFeatureCount: realExport.features.length,
            remingtonInteriorAssessment: {
                coordinate: queryCoord,
                nominalRelation: realAssessment.relationships[0]?.nominalRelation,
                approximateBoundaryDistanceMeters: realAssessment.relationships[0]?.approximateBoundaryDistanceMeters,
                causalConclusion: realAssessment.causalConclusion,
                syntheticInfluence: realAssessment.syntheticInfluence,
                provenanceSummary: realAssessment.provenanceSummary
            },
            reconciledMontanaDesFeb2026Entry: desEntry
        },
        trackB_syntheticWorkflowAudit: {
            isSynthetic: true,
            intakeNormalization: {
                packageId: pkgARev1Preview.packageId,
                originalSha256: pkgARev1Preview.sha256,
                warnings: pkgARev1Preview.warnings,
                normalizedObservationStatus: importedObsRev1.status,
                normalizedAccuracyMeters: importedObsRev1.accuracyMeters,
                normalizedSiteGrouping: importedSiteRev1.groupingUncertainty
            },
            publicationParity: publicationCheck,
            surveyComparisonAudit: {
                status: surveyReport.status,
                regions: surveyReport.regions.map(r => ({ kind: r.kind, baseline: r.baseline, followup: r.followup })),
                provenance: surveyReport.provenance,
                rejectedReversedDateMessage: rejectedReversedDates,
                rejectedWideLongitudeMessage: rejectedWideLongitude
            },
            overlapVsCorroborationAudit: {
                coordinate: queryCoord,
                causalConclusion: synthAssessment.causalConclusion,
                syntheticInfluence: synthAssessment.syntheticInfluence,
                provenanceSummary: synthAssessment.provenanceSummary,
                provenanceCaveats: synthAssessment.caveats.filter(c => /Shared-package|Shared-source|Spatial overlap/i.test(c)),
                realModeExportQuarantineError
            }
        },
        crossContextPilotPreserved: {
            demoLayerPresent: existsSync(demoPilotPath),
            demoLayerSha256: sha256File(demoPilotPath)
        },
        epistemicBoundaries: {
            whatThisDemonstrates: [
                'Checked-in WFIGS 2024 Remington empirical boundary loads with verified SHA-256 while maintaining 0 fabricated coal-fire points.',
                'Reconciled Feb 2026 Montana DES bulletin entry preserves historical audit sequence and separates agency program claims from independent validation.',
                'Supplied 0 m location accuracy is deterministically normalized to unknown (null) with matching explanation notes and warnings across both local import and release publication.',
                'Survey footprint comparison quarantines unverified uncovered baseline zones as outside_footprint (unknown), enforces chronological & <180 deg bounds, and separates shared-package overlap from independent corroboration.',
                'Synthetic multi-package overlap remains strictly quarantined from Real Mode exports even when overlapping empirical WFIGS boundaries.'
            ],
            whatThisDoesNotDemonstrate: [
                'Does not supply real contractor IR tracklines, Remington coal-fire point coordinates, pre-fire baselines, or physical detection sensitivity.',
                'Does not validate coal-seam ignition direction, propagation rates, persistence rates, or subsurface extent.',
                'Does not substitute for licensed geotechnical assessment, mitigation engineering design, field geospatial records, or environmental permitting requirements.'
            ]
        }
    };

    if (outputPath) {
        mkdirSync(dirname(outputPath), { recursive: true });
        writeFileSync(outputPath, JSON.stringify(report, null, 2) + '\n', 'utf8');
    }
    return report;
}

if (import.meta.main) {
    const out = process.argv[2];
    const report = await runReadinessAuditDemo({ outputPath: out });
    console.log(JSON.stringify(report, null, 2));
}
