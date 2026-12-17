import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  REQUIRED_COLUMNS,
  evaluateCombinedNfr01,
  scoreBrowserCsv,
} from './score-f07-nfr01.mjs';

function buildSyntheticCsv({
  browser = 'android_chrome',
  count = 100,
  mutateRow,
} = {}) {
  const lines = [REQUIRED_COLUMNS.join(',')];
  for (let seq = 1; seq <= count; seq += 1) {
    const base = {
      run_id: `run-${browser}-synth`,
      device_browser: browser,
      build_revision: 'synth-sha',
      device_model: browser === 'android_chrome' ? 'Pixel 8' : 'iPhone 15',
      os_version: browser === 'android_chrome' ? 'Android 15' : 'iOS 18',
      browser_version: browser === 'android_chrome' ? 'Chrome 131' : 'Safari 18',
      network_profile: '4G-synthetic',
      sequence: String(seq),
      scan_id: `${browser}-scan-${String(seq).padStart(3, '0')}`,
      fixture_id: `tkt_synth_${seq}`,
      event_id: 'evt_published_paid',
      operation: seq <= 50 ? 'CHECK_IN' : 'CHECK_OUT',
      expected_result: seq > 80 ? 'INVALID' : 'VALID',
      displayed_result: seq > 80 ? 'INVALID' : 'VALID',
      recorded_time_displayed: seq > 80 ? '' : '2026-12-17T10:00:00+07:00',
      redacted_server_trace_id: `trace-${seq}`,
      t0_ms: '1000.0',
      t1_ms: '1500.0',
      elapsed_ms: '500.0',
      uncertainty_ms: '10.0',
      display_evidence_ref: `video://run/${seq}`,
      network_server_outcome: 'OK',
      notes: '',
    };
    const row = mutateRow ? mutateRow(seq, base) : base;
    lines.push(REQUIRED_COLUMNS.map((col) => row[col]).join(','));
  }
  return lines.join('\n') + '\n';
}

describe('F07 NFR-01 local scorer synthetic verification (TC-F07-14)', () => {
  it('scores exact 2000ms inclusive as HIT, 2000.1ms as MISS, and straddling uncertainty as UNVERIFIED (MISS)', () => {
    const csv = buildSyntheticCsv({
      mutateRow: (seq, row) => {
        if (seq === 1) {
          // Exact 2000ms upper bound -> HIT
          return {
            ...row,
            t0_ms: '1000.0',
            t1_ms: '2990.0',
            elapsed_ms: '1990.0',
            uncertainty_ms: '10.0',
          };
        }
        if (seq === 2) {
          // Immediately above boundary (2000.1ms, 0 uncertainty) -> MISS
          return {
            ...row,
            t0_ms: '1000.0',
            t1_ms: '3000.1',
            elapsed_ms: '2000.1',
            uncertainty_ms: '0',
          };
        }
        if (seq === 3) {
          // Uncertainty straddles 2000ms ([1985, 2005]) -> UNVERIFIED (MISS)
          return {
            ...row,
            t0_ms: '1000.0',
            t1_ms: '2995.0',
            elapsed_ms: '1995.0',
            uncertainty_ms: '10.0',
          };
        }
        if (seq === 4) {
          // Missing display evidence -> UNVERIFIED (MISS)
          return {
            ...row,
            display_evidence_ref: '',
          };
        }
        if (seq === 5) {
          // Network failure -> MISS (kept in denominator)
          return {
            ...row,
            displayed_result: 'ERROR',
            recorded_time_displayed: '',
            network_server_outcome: 'NETWORK_ERROR',
          };
        }
        return row;
      },
    });

    const result = scoreBrowserCsv(csv, 'boundary-test');
    assert.equal(result.status, 'PASS');
    assert.equal(result.hits, 96);
    assert.equal(result.misses, 4);
    assert.equal(result.unverified, 2);
    assert.equal(result.sampleBreakdown[0].verdict, 'HIT');
    assert.equal(result.sampleBreakdown[1].verdict, 'MISS');
    assert.equal(result.sampleBreakdown[2].verdict, 'UNVERIFIED');
    assert.equal(result.sampleBreakdown[3].verdict, 'UNVERIFIED');
    assert.equal(result.sampleBreakdown[4].verdict, 'MISS');
  });

  it('distinguishes 94 (FAIL), 95 (PASS), and 96 (PASS) hits and forbids pooling across browsers', () => {
    const makeWithMisses = (browser, missCount) =>
      scoreBrowserCsv(
        buildSyntheticCsv({
          browser,
          mutateRow: (seq, row) =>
            seq <= missCount
              ? {
                  ...row,
                  t0_ms: '1000',
                  t1_ms: '3100',
                  elapsed_ms: '2100',
                  uncertainty_ms: '0',
                }
              : row,
        }),
      );

    const r94 = makeWithMisses('android_chrome', 6);
    const r95 = makeWithMisses('android_chrome', 5);
    const r96 = makeWithMisses('iphone_safari', 4);
    const r98 = makeWithMisses('android_chrome', 2);
    const ios94 = makeWithMisses('iphone_safari', 6);

    assert.equal(r94.hits, 94);
    assert.equal(r94.passed, false);
    assert.equal(r95.hits, 95);
    assert.equal(r95.passed, true);
    assert.equal(r96.hits, 96);
    assert.equal(r96.passed, true);

    // 95 Android + 96 iPhone -> PASS
    const bothPass = evaluateCombinedNfr01([r95, r96]);
    assert.equal(bothPass.overallPassed, true);
    assert.equal(bothPass.overallStatus, 'PASS');

    // 98 Android + 94 iPhone -> FAIL (even though average is 96!)
    const pooledTrap = evaluateCombinedNfr01([r98, ios94]);
    assert.equal(pooledTrap.overallPassed, false);
    assert.equal(pooledTrap.overallStatus, 'FAIL');
  });

  it('rejects incomplete datasets (<100), duplicate scan_ids, and missing required browser', () => {
    const incomplete = scoreBrowserCsv(buildSyntheticCsv({ count: 99 }));
    assert.equal(incomplete.status, 'INCOMPLETE_SAMPLE');
    assert.equal(incomplete.passed, false);

    const dupScanId = scoreBrowserCsv(
      buildSyntheticCsv({
        mutateRow: (seq, row) =>
          seq === 2 ? { ...row, scan_id: 'android_chrome-scan-001' } : row,
      }),
    );
    assert.equal(dupScanId.status, 'INVALID_DATA');
    assert.equal(dupScanId.passed, false);
    assert.match(dupScanId.errors[0], /duplicate scan_id/i);

    const singleBrowser = evaluateCombinedNfr01([
      scoreBrowserCsv(buildSyntheticCsv({ browser: 'android_chrome' })),
    ]);
    assert.equal(singleBrowser.overallStatus, 'INCOMPLETE_BROWSERS');
    assert.equal(singleBrowser.overallPassed, false);
    assert.deepEqual(singleBrowser.missingBrowsers, ['iphone_safari']);

    // Accepts human-spaced browser aliases and rejects missing device/network metadata
    const spacedAlias = scoreBrowserCsv(
      buildSyntheticCsv({ browser: 'Android Chrome' }),
    );
    assert.equal(spacedAlias.browser, 'android_chrome');
    assert.equal(spacedAlias.status, 'PASS');

    const missingNetwork = scoreBrowserCsv(
      buildSyntheticCsv({
        mutateRow: (seq, row) =>
          seq === 1 ? { ...row, network_profile: '' } : row,
      }),
    );
    assert.equal(missingNetwork.status, 'INVALID_DATA');
    assert.match(missingNetwork.errors[0], /missing required metadata/i);
  });
});
