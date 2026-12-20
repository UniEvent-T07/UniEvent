// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { DemoControls } from './demo-controls';
import type { Session } from './fixtures';

const admin: Session = { id: 'demo-admin', displayName: 'Demo', demo: true, demoRun: 'abc',
  roles: [{ role: 'ADMINISTRATOR', scopeType: null, scopeId: null }] };
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

it('does not expose demo controls to a regular session', () => {
  const fetch = vi.fn();
  vi.stubGlobal('fetch', fetch);
  render(<DemoControls session={{ ...admin, demo: false }} />);
  expect(screen.queryByText('Khôi phục dữ liệu demo')).toBeNull();
  expect(fetch).not.toHaveBeenCalled();
});

it('shows the shared run to attendees but no reset action', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => ({ runId: 'abc' }) }));
  render(<DemoControls session={{ ...admin, roles: [{ role: 'ATTENDEE', scopeType: null, scopeId: null }] }} />);
  await waitFor(() => expect(screen.getByText('abc')).toBeTruthy());
  expect(screen.queryByRole('button', { name: 'Khôi phục dữ liệu demo' })).toBeNull();
});

it('cancelling confirmation never sends a reset request', async () => {
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', { configurable: true,
    value: vi.fn(function (this: HTMLDialogElement) { this.setAttribute('open', ''); }) });
  Object.defineProperty(HTMLDialogElement.prototype, 'close', { configurable: true,
    value: vi.fn(function (this: HTMLDialogElement) { this.removeAttribute('open'); }) });
  const fetch = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ runId: 'abc' }) });
  vi.stubGlobal('fetch', fetch);
  render(<DemoControls session={admin} />);
  await waitFor(() => expect(fetch).toHaveBeenCalled());
  fireEvent.click(screen.getByRole('button', { name: 'Khôi phục dữ liệu demo' }));
  fireEvent.click(screen.getByRole('button', { name: 'Hủy', hidden: true }));
  expect(fetch.mock.calls.every(([url]) => url === '/api/demo/status')).toBe(true);
});
