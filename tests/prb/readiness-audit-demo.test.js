import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { runReadinessAuditDemo } from '../../scripts/prb/demonstrate_readiness_audit.ts';

describe('Investigation 002 readiness audit demonstration', () => {
    it('keeps empirical WFIGS baseline clean while verifying synthetic intake, publication, and corroboration guards', async () => {
        const report = await runReadinessAuditDemo();

        assert.equal(report.trackA_empiricalBaseline.isSynthetic, false);
        assert.deepEqual(report.trackA_empiricalBaseline.activeRecordCounts, {
            wildfirePerimeters: 1,
            coalFireObservations: 0,
            surveys: 0,
            geologicalFeatures: 0
        });
        assert.equal(report.trackA_empiricalBaseline.remingtonInteriorAssessment.syntheticInfluence, false);
        assert.equal(report.trackA_empiricalBaseline.remingtonInteriorAssessment.causalConclusion, 'unresolved');
        assert.equal(report.trackA_empiricalBaseline.reconciledMontanaDesFeb2026Entry?.evidenceCategory, 'agency_program_update');

        const synth = report.trackB_syntheticWorkflowAudit;
        assert.equal(synth.isSynthetic, true);
        assert.equal(synth.intakeNormalization.normalizedAccuracyMeters, null);
        assert.equal(synth.intakeNormalization.normalizedObservationStatus, 'unverified_report');
        assert.equal(synth.publicationParity.rev1PublishedAccuracyMeters, null);
        assert.equal(synth.publicationParity.rev1ZeroNotePreserved, true);
        assert.deepEqual(synth.surveyComparisonAudit.regions, [
            { kind: 'both', baseline: 'anomalies_detected', followup: 'no_thermal_anomaly_detected' },
            { kind: 'baseline_only', baseline: 'anomalies_detected', followup: 'outside_footprint' },
            { kind: 'followup_only', baseline: 'outside_footprint', followup: 'no_thermal_anomaly_detected' }
        ]);
        assert.equal(synth.surveyComparisonAudit.provenance.relationship, 'shared_local_package');
        assert.equal(synth.surveyComparisonAudit.provenance.independentCorroboration, false);
        assert.match(synth.surveyComparisonAudit.rejectedReversedDateMessage, /after the baseline/);
        assert.match(synth.surveyComparisonAudit.rejectedWideLongitudeMessage, /180 degrees/);
        assert.equal(synth.overlapVsCorroborationAudit.provenanceSummary?.independentCorroboration, false);
        assert.equal(synth.overlapVsCorroborationAudit.provenanceSummary?.sharedPackages.length, 1);
        assert.match(synth.overlapVsCorroborationAudit.realModeExportQuarantineError, /synthetic/i);
        assert.equal(report.crossContextPilotPreserved.demoLayerPresent, true);
    });
});
