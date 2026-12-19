#!/usr/bin/env node
/**
 * Local NFR-01 (TC-F07-14) scorer for UniEvent F07 QR Check-in/Check-out.
 * Zero external dependencies.
 *
 * Usage:
 *   node scripts/score-f07-nfr01.mjs <android-chrome.csv> [iphone-safari.csv]
 *
 * Rules (docs/test/F07.md TC-F07-14):
 * - Each physical phone browser requires exactly 100 decoded attempts (sequence 1..100, unique scan_id).
 * - A sample is a HIT only when:
 *     1) network_server_outcome === 'OK'
 *     2) displayed_operation === operation (CHECK_IN or CHECK_OUT)
 *     3) displayed_result === expected_result (expected INVALID on time is a HIT)
 *     4) recorded_time_displayed is a valid ISO-8601 timestamp with offset when expected_result is
 *        VALID or ALREADY_USED, and is strictly empty when expected_result is INVALID
 *     5) redacted_server_trace_id is non-empty (correlatable with backend `f07.scan.completed` log)
 *     6) display_evidence_ref is non-empty
 *     7) | (t1_ms - t0_ms) - elapsed_ms | <= 0.05 ms and upper_bound_ms = elapsed_ms + uncertainty_ms <= 2000 (inclusive)
 * - Samples whose uncertainty interval straddles 2000 ms or lack verifiable trace/display evidence
 *   are marked UNVERIFIED and remain in the 100-sample denominator as MISS.
 * - Each browser passes separately at >= 95 / 100 hits. Overall NFR-01 passes only when
 *   BOTH android_chrome and iphone_safari pass separately without duplicate browsers (never pooled).
 */

import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export const REQUIRED_COLUMNS = [
  'run_id',
  'device_browser',
  'build_revision',
  'device_model',
  'os_version',
  'browser_version',
  'network_profile',
  'sequence',
  'scan_id',
  'fixture_id',
  'event_id',
  'operation',
  'displayed_operation',
  'expected_result',
  'displayed_result',
  'recorded_time_displayed',
  'redacted_server_trace_id',
  't0_ms',
  't1_ms',
  'elapsed_ms',
  'uncertainty_ms',
  'display_evidence_ref',
  'network_server_outcome',
  'notes',
];

export const NFR01_LIMIT_MS = 2000;
export const NFR01_REQUIRED_SAMPLES = 100;
export const NFR01_MIN_HITS = 95;
export const NFR01_ELAPSED_TOLERANCE_MS = 0.05;

const ALLOWED_OPERATIONS = new Set(['CHECK_IN', 'CHECK_OUT']);
const ALLOWED_EXPECTED = new Set(['VALID', 'ALREADY_USED', 'INVALID']);
const ALLOWED_DISPLAYED = new Set([
  'VALID',
  'ALREADY_USED',
  'INVALID',
  'ERROR',
  'MISSING',
]);
const ALLOWED_NETWORK = new Set(['OK', 'NETWORK_ERROR', 'SERVER_ERROR', 'TIMEOUT']);

const ISO8601_WITH_OFFSET_RE =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,9}))?(Z|([+-])(\d{2}):(\d{2}))$/;

function daysInMonth(year, month) {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

export function isValidIso8601Timestamp(raw) {
  if (typeof raw !== 'string') return false;
  const trimmed = raw.trim();
  const match = ISO8601_WITH_OFFSET_RE.exec(trimmed);
  if (!match) return false;

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = Number(match[6]);

  if (month < 1 || month > 12) return false;
  if (day < 1 || day > daysInMonth(year, month)) return false;
  if (hour < 0 || hour > 23) return false;
  if (minute < 0 || minute > 59) return false;
  if (second < 0 || second > 59) return false;

  if (match[8] !== 'Z') {
    const offsetHours = Number(match[10]);
    const offsetMinutes = Number(match[11]);
    if (offsetHours > 23 || offsetMinutes > 59) return false;
  }

  return Number.isFinite(Date.parse(trimmed));
}

function isPresentTraceId(raw) {
  if (typeof raw !== 'string') return false;
  const trimmed = raw.trim();
  return trimmed.length > 0 && trimmed !== '-' && trimmed !== '—';
}

export function parseCsv(text) {
  const clean = text.replace(/^\uFEFF/, '');
  const rows = [];
  let row = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < clean.length; i += 1) {
    const ch = clean[i];
    if (inQuotes) {
      if (ch === '"') {
        if (clean[i + 1] === '"') {
          cell += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(cell);
      cell = '';
    } else if (ch === '\r') {
      // handled on \n
    } else if (ch === '\n') {
      row.push(cell);
      if (row.some((v) => v.trim() !== '')) {
        rows.push(row);
      }
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }
  if (cell.length > 0 || row.length > 0) {
    row.push(cell);
    if (row.some((v) => v.trim() !== '')) {
      rows.push(row);
    }
  }
  return rows;
}

const BROWSER_ALIASES = new Map([
  ['android_chrome', 'android_chrome'],
  ['android chrome', 'android_chrome'],
  ['android-chrome', 'android_chrome'],
  ['iphone_safari', 'iphone_safari'],
  ['iphone safari', 'iphone_safari'],
  ['iphone-safari', 'iphone_safari'],
  ['ios_safari', 'iphone_safari'],
  ['ios safari', 'iphone_safari'],
]);

function normalizeBrowserLabel(raw) {
  const key = raw.trim().toLowerCase().replace(/\s+/g, ' ');
  return BROWSER_ALIASES.get(key) ?? null;
}

function parseFiniteNumber(raw) {
  if (typeof raw !== 'string' || raw.trim() === '') return null;
  const num = Number(raw.trim());
  return Number.isFinite(num) ? num : null;
}

export function scoreBrowserCsv(csvText, label = 'dataset') {
  const rows = parseCsv(csvText);
  const errors = [];

  if (rows.length === 0) {
    return {
      label,
      browser: null,
      status: 'INCOMPLETE_SAMPLE',
      passed: false,
      totalRows: 0,
      hits: 0,
      misses: 0,
      unverified: 0,
      errors: ['CSV file is empty.'],
      sampleBreakdown: [],
    };
  }

  const header = rows[0].map((h) => h.trim());
  const missingCols = REQUIRED_COLUMNS.filter((col) => !header.includes(col));
  if (missingCols.length > 0) {
    return {
      label,
      browser: null,
      status: 'INVALID_FORMAT',
      passed: false,
      totalRows: Math.max(0, rows.length - 1),
      hits: 0,
      misses: 0,
      unverified: 0,
      errors: [`Missing required columns: ${missingCols.join(', ')}`],
      sampleBreakdown: [],
    };
  }

  const colIndex = Object.fromEntries(header.map((col, idx) => [col, idx]));
  const dataRows = rows.slice(1);
  const seenScanIds = new Set();
  const seenSequences = new Set();
  const browsers = new Set();
  const sampleBreakdown = [];

  let hits = 0;
  let misses = 0;
  let unverified = 0;

  for (let r = 0; r < dataRows.length; r += 1) {
    const rawRow = dataRows[r];
    const lineNo = r + 2;
    if (rawRow.length !== header.length) {
      errors.push(
        `Line ${lineNo}: expected ${header.length} columns, found ${rawRow.length}.`,
      );
      continue;
    }

    const get = (col) => rawRow[colIndex[col]].trim();
    const runId = get('run_id');
    const rawBrowser = get('device_browser');
    const browser = normalizeBrowserLabel(rawBrowser);
    const buildRevision = get('build_revision');
    const deviceModel = get('device_model');
    const osVersion = get('os_version');
    const browserVersion = get('browser_version');
    const networkProfile = get('network_profile');
    const seqStr = get('sequence');
    const scanId = get('scan_id');
    const fixtureId = get('fixture_id');
    const eventId = get('event_id');
    const operation = get('operation').toUpperCase();
    const displayedOperation = get('displayed_operation').toUpperCase();
    const expectedResult = get('expected_result').toUpperCase();
    const displayedResult = get('displayed_result').toUpperCase();
    const recordedTimeDisplayed = get('recorded_time_displayed');
    const redactedServerTraceId = get('redacted_server_trace_id');
    const displayEvidenceRef = get('display_evidence_ref');
    const networkOutcome = get('network_server_outcome').toUpperCase();

    if (
      !runId ||
      !rawBrowser ||
      !buildRevision ||
      !deviceModel ||
      !osVersion ||
      !browserVersion ||
      !networkProfile ||
      !scanId ||
      !fixtureId ||
      !eventId
    ) {
      errors.push(
        `Line ${lineNo}: missing required metadata (run_id, device_browser, build_revision, device_model, os_version, browser_version, network_profile, scan_id, fixture_id, or event_id).`,
      );
      continue;
    }

    if (!browser) {
      errors.push(
        `Line ${lineNo}: unrecognized device_browser "${rawBrowser}" (expected android_chrome or iphone_safari).`,
      );
      continue;
    }

    browsers.add(browser);

    const sequence = Number(seqStr);
    if (
      !Number.isInteger(sequence) ||
      sequence < 1 ||
      sequence > NFR01_REQUIRED_SAMPLES
    ) {
      errors.push(
        `Line ${lineNo}: sequence "${seqStr}" must be an integer between 1 and ${NFR01_REQUIRED_SAMPLES}.`,
      );
      continue;
    }
    if (seenSequences.has(sequence)) {
      errors.push(`Line ${lineNo}: duplicate sequence ${sequence}.`);
      continue;
    }
    seenSequences.add(sequence);

    if (seenScanIds.has(scanId)) {
      errors.push(`Line ${lineNo}: duplicate scan_id "${scanId}".`);
      continue;
    }
    seenScanIds.add(scanId);

    if (!ALLOWED_OPERATIONS.has(operation)) {
      errors.push(`Line ${lineNo}: invalid operation "${operation}".`);
      continue;
    }
    if (!ALLOWED_EXPECTED.has(expectedResult)) {
      errors.push(`Line ${lineNo}: invalid expected_result "${expectedResult}".`);
      continue;
    }
    if (!ALLOWED_DISPLAYED.has(displayedResult)) {
      errors.push(`Line ${lineNo}: invalid displayed_result "${displayedResult}".`);
      continue;
    }
    if (!ALLOWED_NETWORK.has(networkOutcome)) {
      errors.push(
        `Line ${lineNo}: invalid network_server_outcome "${networkOutcome}".`,
      );
      continue;
    }

    const t0 = parseFiniteNumber(get('t0_ms'));
    const t1 = parseFiniteNumber(get('t1_ms'));
    const elapsedRaw = parseFiniteNumber(get('elapsed_ms'));
    const uncertainty = parseFiniteNumber(get('uncertainty_ms'));

    if (networkOutcome !== 'OK') {
      misses += 1;
      sampleBreakdown.push({
        sequence,
        scanId,
        verdict: 'MISS',
        reason: `NETWORK_OR_SERVER_FAILURE:${networkOutcome}`,
      });
      continue;
    }

    if (displayedOperation !== operation) {
      misses += 1;
      sampleBreakdown.push({
        sequence,
        scanId,
        verdict: 'MISS',
        reason: `OPERATION_MISMATCH:expected=${operation},displayed=${displayedOperation || 'EMPTY'}`,
      });
      continue;
    }

    if (displayedResult !== expectedResult) {
      misses += 1;
      sampleBreakdown.push({
        sequence,
        scanId,
        verdict: 'MISS',
        reason: `OUTCOME_MISMATCH:expected=${expectedResult},displayed=${displayedResult}`,
      });
      continue;
    }

    if (expectedResult === 'VALID' || expectedResult === 'ALREADY_USED') {
      if (!isValidIso8601Timestamp(recordedTimeDisplayed)) {
        misses += 1;
        sampleBreakdown.push({
          sequence,
          scanId,
          verdict: 'MISS',
          reason: `INVALID_OR_MISSING_DISPLAYED_RECORDED_TIME:${recordedTimeDisplayed || 'EMPTY'}`,
        });
        continue;
      }
    } else if (expectedResult === 'INVALID' && recordedTimeDisplayed !== '') {
      misses += 1;
      sampleBreakdown.push({
        sequence,
        scanId,
        verdict: 'MISS',
        reason: `UNEXPECTED_DISPLAYED_RECORDED_TIME_ON_INVALID:${recordedTimeDisplayed}`,
      });
      continue;
    }

    if (
      t0 === null ||
      t1 === null ||
      elapsedRaw === null ||
      uncertainty === null ||
      uncertainty < 0
    ) {
      errors.push(
        `Line ${lineNo}: invalid timing numbers (t0_ms, t1_ms, elapsed_ms, uncertainty_ms must be finite and uncertainty_ms >= 0).`,
      );
      continue;
    }

    const derivedElapsed = t1 - t0;
    if (derivedElapsed < 0) {
      errors.push(`Line ${lineNo}: t1_ms (${t1}) is earlier than t0_ms (${t0}).`);
      continue;
    }
    if (Math.abs(derivedElapsed - elapsedRaw) > NFR01_ELAPSED_TOLERANCE_MS) {
      errors.push(
        `Line ${lineNo}: elapsed_ms (${elapsedRaw}) disagrees with t1_ms - t0_ms (${derivedElapsed}) beyond ${NFR01_ELAPSED_TOLERANCE_MS} ms.`,
      );
      continue;
    }

    if (!isPresentTraceId(redactedServerTraceId)) {
      unverified += 1;
      misses += 1;
      sampleBreakdown.push({
        sequence,
        scanId,
        verdict: 'UNVERIFIED',
        reason: 'MISSING_SERVER_TRACE_ID',
      });
      continue;
    }

    if (!displayEvidenceRef) {
      unverified += 1;
      misses += 1;
      sampleBreakdown.push({
        sequence,
        scanId,
        verdict: 'UNVERIFIED',
        reason: 'MISSING_DISPLAY_EVIDENCE',
      });
      continue;
    }

    const lowerBound = derivedElapsed - uncertainty;
    const upperBound = derivedElapsed + uncertainty;

    if (upperBound <= NFR01_LIMIT_MS) {
      hits += 1;
      sampleBreakdown.push({
        sequence,
        scanId,
        verdict: 'HIT',
        elapsedMs: derivedElapsed,
        upperBoundMs: upperBound,
        reason: 'WITHIN_2000MS_INCLUSIVE',
      });
    } else if (lowerBound <= NFR01_LIMIT_MS && upperBound > NFR01_LIMIT_MS) {
      unverified += 1;
      misses += 1;
      sampleBreakdown.push({
        sequence,
        scanId,
        verdict: 'UNVERIFIED',
        elapsedMs: derivedElapsed,
        lowerBoundMs: lowerBound,
        upperBoundMs: upperBound,
        reason: 'UNCERTAINTY_STRADDLES_2000MS_BOUNDARY',
      });
    } else {
      misses += 1;
      sampleBreakdown.push({
        sequence,
        scanId,
        verdict: 'MISS',
        elapsedMs: derivedElapsed,
        upperBoundMs: upperBound,
        reason: 'EXCEEDED_2000MS_LIMIT',
      });
    }
  }

  if (browsers.size > 1) {
    errors.push(
      `Multiple browsers mixed in one CSV (${[...browsers].join(', ')}). Keep each browser separate.`,
    );
  }

  const browserName = browsers.size === 1 ? [...browsers][0] : null;
  const totalRows = dataRows.length;

  if (errors.length > 0) {
    return {
      label,
      browser: browserName,
      status: 'INVALID_DATA',
      passed: false,
      totalRows,
      hits,
      misses,
      unverified,
      errors,
      sampleBreakdown,
    };
  }

  if (totalRows !== NFR01_REQUIRED_SAMPLES || seenSequences.size !== NFR01_REQUIRED_SAMPLES) {
    return {
      label,
      browser: browserName,
      status: 'INCOMPLETE_SAMPLE',
      passed: false,
      totalRows,
      hits,
      misses,
      unverified,
      errors: [
        `Expected exactly ${NFR01_REQUIRED_SAMPLES} unique sequences (1..${NFR01_REQUIRED_SAMPLES}), found ${totalRows} rows (${seenSequences.size} unique).`,
      ],
      sampleBreakdown,
    };
  }

  const passed = hits >= NFR01_MIN_HITS;
  return {
    label,
    browser: browserName,
    status: passed ? 'PASS' : 'FAIL',
    passed,
    totalRows,
    hits,
    misses,
    unverified,
    errors: [],
    sampleBreakdown,
  };
}

export function evaluateCombinedNfr01(browserResults) {
  const byBrowser = new Map();
  const duplicateBrowsers = new Set();

  for (const result of browserResults) {
    if (result.browser) {
      if (byBrowser.has(result.browser)) {
        duplicateBrowsers.add(result.browser);
      } else {
        byBrowser.set(result.browser, result);
      }
    }
  }

  if (duplicateBrowsers.size > 0) {
    return {
      overallStatus: 'DUPLICATE_BROWSERS',
      overallPassed: false,
      duplicateBrowsers: [...duplicateBrowsers],
      missingBrowsers: ['android_chrome', 'iphone_safari'].filter(
        (b) => !byBrowser.has(b),
      ),
      results: browserResults,
    };
  }

  const android = byBrowser.get('android_chrome') ?? null;
  const ios = byBrowser.get('iphone_safari') ?? null;

  const missingBrowsers = [];
  if (!android) missingBrowsers.push('android_chrome');
  if (!ios) missingBrowsers.push('iphone_safari');

  if (missingBrowsers.length > 0) {
    return {
      overallStatus: 'INCOMPLETE_BROWSERS',
      overallPassed: false,
      duplicateBrowsers: [],
      missingBrowsers,
      results: browserResults,
    };
  }

  const overallPassed = android.passed && ios.passed;
  return {
    overallStatus: overallPassed ? 'PASS' : 'FAIL',
    overallPassed,
    duplicateBrowsers: [],
    missingBrowsers: [],
    results: [android, ios],
  };
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const files = process.argv.slice(2);
  if (files.length === 0) {
    console.error(
      'Usage: node scripts/score-f07-nfr01.mjs <android-chrome.csv> [iphone-safari.csv]',
    );
    process.exit(2);
  }
  const results = files.map((file) =>
    scoreBrowserCsv(readFileSync(file, 'utf8'), file),
  );
  const summary = evaluateCombinedNfr01(results);
  console.log(JSON.stringify(summary, null, 2));
  process.exit(summary.overallPassed ? 0 : 1);
}
