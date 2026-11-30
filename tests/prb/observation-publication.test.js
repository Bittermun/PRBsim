import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ZERO_ACCURACY_CONVERSION_NOTE } from '../../src/prb/data/load.ts';
import {
    buildObservationRelease,
    collectPublicationWarnings,
    validateObservationRelease
} from '../../src/prb/data/observation-publication.ts';
import { publishObservations } from '../../scripts/prb/publish_observations.ts';

function basePackage({ accuracyMeters = 12, notes = 'Supplied field note', revision = 1, isSynthetic = false } = {}) {
    return {
        schemaVersion: 1,
        packageId: 'pub-accuracy-test',
        revision,
        isSynthetic,
        sources: [{
            id: 'src-1',
            name: 'Unreviewed test feed',
            publisher: 'Test Publisher',
            retrievalDate: '2026-10-20',
            url: 'https://example.invalid/feed',
            license: 'CC0-1.0',
            crs: 'EPSG:4326',
            spatialAccuracy: 'Unknown',
            limitations: 'Controlled unit test fixture.',
            isSynthetic
        }],
        sites: [{
            id: 'site-1',
            name: 'Test site',
            coalSeam: 'Unknown',
            groupingUncertainty: 'unresolved_multi_vent',
            groupingNotes: 'Unresolved',
            boundaryGeometry: null,
            isSynthetic
        }],
        observations: [{
            id: 'obs-1',
            siteId: 'site-1',
            label: 'Test observation',
            observationDate: '2026-10-15',
            datePrecision: 'day',
            status: 'unverified_report',
            evidenceMethods: ['visual_smoke'],
            accuracyMeters,
            sourceId: 'src-1',
            notes,
            isSynthetic,
            geometry: { type: 'Point', coordinates: [-106.25, 45.05] }
        }],
        surveys: []
    };
}

describe('Observation publication zero-accuracy and chronological checks', () => {
    it('converts supplied zero accuracy to unknown with shared warning and note matching intake', () => {
        const pkg = basePackage({ accuracyMeters: 0, notes: '' });
        const warnings = collectPublicationWarnings(pkg);
        assert.deepEqual(warnings, ['Observation obs-1: supplied zero accuracy converted to unknown.']);

        const digest = createHash('sha256').update(JSON.stringify(pkg)).digest('hex');
        const release = buildObservationRelease(pkg, { releasedOn: '2026-10-21', reasons: {} }, digest, null);
        const feature = release.features[0];
        assert.equal(feature.properties.accuracyMeters, null);
        assert.equal(feature.properties.notes, ZERO_ACCURACY_CONVERSION_NOTE);

        // Bundled synthetic template (contains accuracyMeters: 0 and explicit null) also converts cleanly
        const samplePath = new URL('../../public/data/prb/templates/synthetic-evidence-package.json', import.meta.url);
        const rawSample = fs.readFileSync(samplePath);
        const samplePkg = JSON.parse(rawSample.toString('utf8'));
        const sampleSha = createHash('sha256').update(rawSample).digest('hex');
        const sampleRelease = buildObservationRelease(samplePkg, { releasedOn: '2026-11-30', reasons: {} }, sampleSha, null);
        assert.equal(sampleRelease.features[0].properties.accuracyMeters, null);
        assert.ok(sampleRelease.features[0].properties.notes.includes(ZERO_ACCURACY_CONVERSION_NOTE));
        assert.equal(sampleRelease.features[1].properties.accuracyMeters, null);
        assert.equal(sampleRelease.features[1].properties.notes.includes(ZERO_ACCURACY_CONVERSION_NOTE), false);
    });

    it('detects revision change when zero accuracy changes to explicit null and surfaces CLI warnings', () => {
        const dir = mkdtempSync(join(tmpdir(), 'prb-pub-zero-'));
        try {
            const p1 = join(dir, 'rev1.json');
            const p2 = join(dir, 'rev2.json');
            const n1 = join(dir, 'rel1.json');
            const n2 = join(dir, 'rel2.json');
            const out = join(dir, 'out');
            fs.writeFileSync(p1, JSON.stringify(basePackage({ accuracyMeters: 0, revision: 1 })));
            fs.writeFileSync(n1, JSON.stringify({ releasedOn: '2026-10-21', reasons: {} }));
            const res1 = publishObservations(p1, n1, out);
            assert.deepEqual(res1.warnings, ['Observation obs-1: supplied zero accuracy converted to unknown.']);
            const released1 = JSON.parse(fs.readFileSync(res1.currentPath, 'utf8'));
            assert.equal(released1.features[0].properties.accuracyMeters, null);
            assert.ok(released1.features[0].properties.notes.includes(ZERO_ACCURACY_CONVERSION_NOTE));

            fs.writeFileSync(p2, JSON.stringify(basePackage({ accuracyMeters: null, revision: 2 })));
            fs.writeFileSync(n2, JSON.stringify({ releasedOn: '2026-10-21', reasons: { 'obs-1': 'Clarified accuracy is unknown rather than zero.' } }));
            const res2 = publishObservations(p2, n2, out);
            assert.deepEqual(res2.warnings, []);
            assert.equal(res2.release.changes[0].action, 'corrected');
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    it('rejects NaN, negative, or raw zero accuracy in releases and enforces release chronology', () => {
        const pkg1 = basePackage({ accuracyMeters: 15, revision: 1 });
        const digest1 = 'a'.repeat(64);
        const rel1 = buildObservationRelease(pkg1, { releasedOn: '2026-11-10', reasons: {} }, digest1, null);

        for (const badAcc of [-1, Number.NaN, 0]) {
            const forged = structuredClone(rel1);
            forged.features[0].properties.accuracyMeters = badAcc;
            assert.throws(() => validateObservationRelease(forged), /Invalid feature/);
        }
        for (const directBad of [-5, Number.NaN]) {
            const badPkg = basePackage({ accuracyMeters: directBad, revision: 2 });
            assert.throws(
                () => buildObservationRelease(badPkg, { releasedOn: '2026-11-11', reasons: { 'obs-1': 'bad' } }, digest1, { data: rel1, sha256: digest1 }),
                /Invalid feature/
            );
        }

        // Chronological release date & revision enforcement
        const pkg2 = basePackage({ accuracyMeters: 20, revision: 2 });
        assert.throws(
            () => buildObservationRelease(pkg2, { releasedOn: '2026-11-09', reasons: { 'obs-1': 'earlier date' } }, 'b'.repeat(64), { data: rel1, sha256: digest1 }),
            /newer dated revision/
        );
        const sameDay = buildObservationRelease(pkg2, { releasedOn: '2026-11-10', reasons: { 'obs-1': 'same-day fix' } }, 'b'.repeat(64), { data: rel1, sha256: digest1 });
        assert.equal(sameDay.release.revision, 2);

        // Existing bundled demo cross-context pilot release remains valid
        const demoUrl = new URL('../../public/data/prb/publications/demo/current.geojson', import.meta.url);
        assert.equal(validateObservationRelease(JSON.parse(fs.readFileSync(demoUrl, 'utf8'))).release.layerId, 'prb-publication-demo');
    });
});
