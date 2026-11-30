import { deepEqual, equal, throws } from 'node:assert/strict';
import { test } from 'node:test';
import { compareSurveys } from '../../src/prb/data/survey-comparison.ts';

const ring = (west, south, east, north) => [
    [west, south], [east, south], [east, north], [west, north], [west, south]
];
const source = {
    id: 'test-source', name: 'Test source', publisher: 'Test', url: 'https://example.invalid/',
    license: 'Test fixture', retrievalDate: '2026-11-22', limitations: '', spatialAccuracy: 'Unknown'
};
const sources = new Map([[source.id, source]]);
const survey = (date, rings) => ({
    id: date, surveyName: date, surveyDate: date, method: 'Test', result: 'anomalies_detected',
    sourceId: source.id, isSynthetic: true, notes: '', geometry: { type: 'Polygon', coordinates: rings }
});

test('a survey hole remains outside its coverage even inside its outer footprint', () => {
    const outer = ring(0, 0, 6, 6);
    const gap = ring(2, 2, 4, 4);
    const baseline = survey('2026-01-01', [outer, [...gap].reverse()]);
    const followup = survey('2026-02-01', [outer]);
    const report = compareSurveys(baseline, followup, sources, new Map());
    deepEqual(report.regions.map(region => region.kind), ['both', 'followup_only']);
    equal(report.regions[0].geometry.coordinates[0].length, 2);
    deepEqual(report.regions[1].geometry.coordinates, [[gap]]);
    equal(report.regions[1].baseline, 'outside_footprint');
});

test('touching footprints have no shared area and different evidence modes cannot be paired', () => {
    const a = survey('2026-01-01', [ring(0, 0, 1, 1)]);
    const b = survey('2026-02-01', [ring(1, 0, 2, 1)]);
    const report = compareSurveys(a, b, sources, new Map());
    deepEqual(report.regions.map(region => region.kind), ['baseline_only', 'followup_only']);
    throws(() => compareSurveys(a, { ...b, isSynthetic: false }, sources, new Map()), /same evidence mode/);
});

test('chronological ordering rejects same-date and reversed follow-up surveys, and handles baseline-only pending state', () => {
    const jan = survey('2026-01-10', [ring(-106.3, 45.0, -106.2, 45.1)]);
    const feb = survey('2026-02-15', [ring(-106.28, 45.02, -106.18, 45.12)]);
    throws(() => compareSurveys(jan, { ...jan, id: 'same-day' }, sources, new Map()), /after the baseline/);
    throws(() => compareSurveys(feb, jan, sources, new Map()), /after the baseline/);

    const pending = compareSurveys(jan, null, sources, new Map());
    equal(pending.status, 'comparison_pending');
    equal(pending.provenance.relationship, 'single_survey');
    equal(pending.provenance.independentCorroboration, false);
    deepEqual(pending.regions.map(r => [r.kind, r.baseline, r.followup]), [
        ['baseline_only', 'anomalies_detected', 'pending']
    ]);
});

test('longitude-span check rejects >= 180 degree footprints individually or combined and accepts < 180 degrees', () => {
    const exact180 = survey('2026-01-01', [ring(-90, 44, 90, 45)]);
    const wideSingle = survey('2026-01-01', [ring(-170, 44, 170, 45)]);
    throws(() => compareSurveys(exact180, null, sources, new Map()), /within 180 degrees of longitude/);
    throws(() => compareSurveys(wideSingle, null, sources, new Map()), /within 180 degrees of longitude/);

    const farWest = survey('2026-01-01', [ring(-170, 44, -160, 45)]);
    const eastSpanning180 = survey('2026-02-01', [ring(20, 44, 30, 45)]);
    throws(() => compareSurveys(farWest, eastSpanning180, sources, new Map()), /within 180 degrees of longitude/);

    const under180 = survey('2026-02-01', [ring(0, 44, 9.9, 45)]);
    const valid = compareSurveys(survey('2026-01-01', [ring(-170, 44, -160, 45)]), under180, sources, new Map());
    equal(valid.status, 'comparison');
});

test('shared-package and shared-source provenance distinguish spatial overlap from independent corroboration', () => {
    const dualSources = new Map([
        ['src-a', { ...source, id: 'src-a', publisher: 'Contractor A' }],
        ['src-b', { ...source, id: 'src-b', publisher: 'Agency B' }]
    ]);
    const a = { ...survey('2026-01-01', [ring(-106.32, 45.0, -106.28, 45.01)]), sourceId: 'src-a' };
    const bSameSrc = { ...survey('2026-02-01', [ring(-106.30, 45.0, -106.26, 45.01)]), sourceId: 'src-a' };
    const bOtherSrc = { ...survey('2026-02-01', [ring(-106.30, 45.0, -106.26, 45.01)]), sourceId: 'src-b' };

    const samePkgRefs = new Map([
        [a.id, { packageId: 'shared-pkg', revision: 1, sha256: 'a'.repeat(64), surveyName: 'Flight 1', surveyNotes: '', sourceName: 'Src A', sourceLimitations: '' }],
        [bOtherSrc.id, { packageId: 'shared-pkg', revision: 1, sha256: 'a'.repeat(64), surveyName: 'Flight 2', surveyNotes: '', sourceName: 'Src B', sourceLimitations: '' }]
    ]);
    const sharedPkgReport = compareSurveys(a, bOtherSrc, dualSources, samePkgRefs);
    equal(sharedPkgReport.provenance.relationship, 'shared_local_package');
    equal(sharedPkgReport.provenance.sharedPackageId, 'shared-pkg');
    equal(sharedPkgReport.provenance.independentCorroboration, false);

    const sharedSrcReport = compareSurveys(a, bSameSrc, dualSources, new Map());
    equal(sharedSrcReport.provenance.relationship, 'shared_source_record');
    equal(sharedSrcReport.provenance.sharedSourceId, 'src-a');
    equal(sharedSrcReport.provenance.independentCorroboration, false);

    const distinctReport = compareSurveys(a, bOtherSrc, dualSources, new Map());
    equal(distinctReport.provenance.relationship, 'distinct_sources_unverified');
    equal(distinctReport.provenance.independentCorroboration, false);
});
