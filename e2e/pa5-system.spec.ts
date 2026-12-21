import { expect, test, type Page } from '@playwright/test';

async function devLogin(page: Page, userCode: string): Promise<void> {
  await page.goto('/dev-login');
  const select = page.locator('#user-code');
  await expect(select).toBeVisible();
  await expect(select.locator(`option[value="${userCode}"]`)).toBeAttached();
  await select.selectOption(userCode);
  await page.getByRole('button', { name: 'Đăng nhập' }).click();
  await page.waitForURL('**/me');
}

test.describe.serial('PA5 Automated System Tests (Chromium E2E: UC-15 & UC-20)', () => {
  let issuedTicketId = '';
  let issuedQrToken = '';

  test('UC-15 Main flow: verified Attendee reserves free ticket, receives issued QR ticket, and views /my-tickets/[id]', async ({
    page,
  }) => {
    await devLogin(page, 'usr_attendee');

    await page.goto('/events/evt_published_free/tickets');
    const screen = page.locator('[data-screen="SC-F05-01"]');
    await expect(screen).toBeVisible();
    await expect(screen.getByRole('heading', { name: 'Published Free Event' })).toBeVisible();

    const freeCard = screen.locator('li.public-ticket-card', { hasText: 'Free' });
    await expect(freeCard).toContainText('Miễn phí (0 VND)');
    await expect(freeCard).toContainText('11 / 12');

    await freeCard.getByRole('button', { name: 'Nhận 1 vé Free' }).click();
    await expect(page.locator('#confirm-reservation-heading')).toHaveText('Xác nhận giữ 1 vé');
    await page.getByRole('button', { name: 'Xác nhận nhận vé miễn phí' }).click();

    const statusBanner = screen.locator('[role="status"]', {
      hasText: 'Đã phát hành vé miễn phí thành công!',
    });
    await expect(statusBanner).toBeVisible();
    await expect(freeCard).toContainText('10 / 12');

    await statusBanner.getByRole('link', { name: /Mở vé QR đã phát hành/ }).click();
    await page.waitForURL('**/orders/**');

    const issuedHeading = page.locator('#issued-ticket-heading');
    await expect(issuedHeading).toHaveText('Vé QR đã phát hành');
    const issuedSection = page.locator('section[aria-labelledby="issued-ticket-heading"]');
    await expect(issuedSection.locator('img')).toBeVisible();

    issuedTicketId = (await issuedSection.locator('code').first().textContent())?.trim() ?? '';
    expect(issuedTicketId.length).toBeGreaterThan(0);

    await page.goto(`/my-tickets/${encodeURIComponent(issuedTicketId)}`);
    const ticketDetail = page.locator('[data-screen="SC-F06-01"]');
    await expect(ticketDetail).toBeVisible();
    await expect(ticketDetail).toContainText('Đã phát vé');
    await expect(ticketDetail).toContainText('Chưa check-in');
    await expect(ticketDetail.locator('code', { hasText: issuedTicketId })).toBeVisible();
    await expect(ticketDetail.locator('img')).toBeVisible();

    const detailRes = await page.request.get(
      `/api/my-tickets/${encodeURIComponent(issuedTicketId)}`,
    );
    expect(detailRes.status()).toBe(200);
    const detailJson = (await detailRes.json()) as {
      id: string;
      qrToken: string;
      attendanceState: string;
    };
    expect(detailJson.id).toBe(issuedTicketId);
    expect(detailJson.attendanceState).toBe('NOT_CHECKED_IN');
    expect(detailJson.qrToken).toMatch(/^UE1\.[^.]+\.evt_published_free\.[A-Za-z0-9_-]+$/);
    expect(detailJson.qrToken).not.toContain('usr_attendee');
    expect(detailJson.qrToken).not.toContain('@');
    issuedQrToken = detailJson.qrToken;
  });

  test('UC-15 Alternative & exception flow: out-of-window sales gating, unauthenticated 401, and non-Attendee 403 rejection', async ({
    browser,
    page,
  }) => {
    await devLogin(page, 'usr_attendee');

    await page.goto('/events/evt_published_sales_closed/tickets');
    const closedScreen = page.locator('[data-screen="SC-F05-01"]');
    await expect(closedScreen.getByRole('heading', { name: 'Published Event With Sales Closed' })).toBeVisible();
    await expect(closedScreen).toContainText('Đã đóng bán');
    await expect(closedScreen.getByRole('button', { name: /Giữ 1 vé|Nhận 1 vé/ })).toHaveCount(0);

    await page.goto('/events/evt_published_presale/tickets');
    const presaleScreen = page.locator('[data-screen="SC-F05-01"]');
    await expect(presaleScreen.getByRole('heading', { name: 'Published Presale Event' })).toBeVisible();
    await expect(presaleScreen).toContainText('Sắp mở bán');
    await expect(presaleScreen.getByRole('button', { name: /Giữ 1 vé|Nhận 1 vé/ })).toHaveCount(0);

    const anonContext = await browser.newContext();
    try {
      const anonPage = await anonContext.newPage();
      await anonPage.goto('/events/evt_published_free/tickets');
      const anonScreen = anonPage.locator('[data-screen="SC-F05-01"]');
      await anonScreen.getByRole('button', { name: 'Nhận 1 vé Free' }).click();
      await anonPage.getByRole('button', { name: 'Xác nhận nhận vé miễn phí' }).click();
      await expect(anonScreen.locator('[role="alert"]')).toContainText(
        'Vui lòng đăng nhập bằng tài khoản Người tham dự đã xác minh để giữ vé.',
      );
      await expect(anonScreen.getByRole('link', { name: 'Đi tới trang đăng nhập' })).toHaveAttribute(
        'href',
        /\/login/,
      );
    } finally {
      await anonContext.close();
    }

    const organiserContext = await browser.newContext();
    try {
      const orgPage = await organiserContext.newPage();
      await devLogin(orgPage, 'usr_organiser_club_a');
      await orgPage.goto('/events/evt_published_free/tickets');
      const orgScreen = orgPage.locator('[data-screen="SC-F05-01"]');
      await orgScreen.getByRole('button', { name: 'Nhận 1 vé Free' }).click();
      await orgPage.getByRole('button', { name: 'Xác nhận nhận vé miễn phí' }).click();
      await expect(orgScreen.locator('[role="alert"]')).toContainText(
        'Tài khoản hiện tại không có quyền Người tham dự hoặc chưa được phép giữ vé.',
      );
      await expect(orgScreen.locator('li.public-ticket-card', { hasText: 'Free' })).toContainText(
        '10 / 12',
      );
    } finally {
      await organiserContext.close();
    }
  });

  test('UC-20 Main flow: assigned Checker validates signed QR check-in and live attendance counter increments', async ({
    browser,
  }) => {
    expect(issuedTicketId).not.toBe('');
    expect(issuedQrToken).toMatch(/^UE1\./);

    const checkerContext = await browser.newContext();
    try {
      const page = await checkerContext.newPage();
      await devLogin(page, 'usr_checker_other_evt');

      await page.goto('/scanner');
      const scanner = page.locator('[data-screen="SC-F07-01"]');
      await expect(scanner).toBeVisible();
      await expect(page.locator('#f07-scanner-event')).toHaveValue('evt_published_free');
      await expect(page.locator('#f07-scanner-operation')).toHaveValue('CHECK_IN');

      const checkedInMetric = scanner
        .locator('.metric', { hasText: 'Đã check-in' })
        .locator('strong');
      await expect(checkedInMetric).toHaveText('0');

      await page.locator('#f07-manual-qr').fill(issuedQrToken);
      await page.getByRole('button', { name: 'Xác thực mã QR' }).click();

      const banner = page.locator('[data-testid="scan-result-banner"]');
      await expect(banner).toBeVisible();
      await expect(banner).toHaveAttribute('data-outcome', 'VALID');
      await expect(banner).toHaveAttribute('data-operation', 'CHECK_IN');
      await expect(banner).toContainText('Hợp lệ · Check-in');
      await expect(banner).toContainText('Đã ghi nhận check-in thành công.');
      await expect(banner).toContainText('(GMT+7)');
      await expect(page.locator('[data-testid="scan-correlation-meta"]')).toContainText(
        issuedTicketId,
      );

      await expect(checkedInMetric).toHaveText('1');
      await expect(scanner.locator('table.data-table tbody tr')).toHaveCount(1);
      await expect(scanner.locator('table.data-table tbody tr').first()).toContainText('Hợp lệ');
    } finally {
      await checkerContext.close();
    }
  });

  test('UC-20 Exception & authorization flow: duplicate check-in returns ALREADY_USED, unassigned event & non-Checker are denied', async ({
    browser,
  }) => {
    expect(issuedQrToken).toMatch(/^UE1\./);

    const checkerContext = await browser.newContext();
    try {
      const page = await checkerContext.newPage();
      await devLogin(page, 'usr_checker_other_evt');

      await page.goto('/scanner');
      const scanner = page.locator('[data-screen="SC-F07-01"]');
      const checkedInMetric = scanner
        .locator('.metric', { hasText: 'Đã check-in' })
        .locator('strong');
      await expect(checkedInMetric).toHaveText('1');

      await page.locator('#f07-manual-qr').fill(issuedQrToken);
      await page.getByRole('button', { name: 'Xác thực mã QR' }).click();

      const banner = page.locator('[data-testid="scan-result-banner"]');
      await expect(banner).toBeVisible();
      await expect(banner).toHaveAttribute('data-outcome', 'ALREADY_USED');
      await expect(banner).toHaveAttribute('data-operation', 'CHECK_IN');
      await expect(banner).toContainText('Đã dùng · Check-in');
      await expect(banner).toContainText('Vé này đã được check-in trước đó.');
      await expect(checkedInMetric).toHaveText('1');

      await page.goto('/scanner?eventId=evt_published_paid');
      await expect(page.locator('[data-testid="unassigned-event-alert"]')).toBeVisible();
    } finally {
      await checkerContext.close();
    }

    const attendeeContext = await browser.newContext();
    try {
      const attendeePage = await attendeeContext.newPage();
      await devLogin(attendeePage, 'usr_attendee');
      await attendeePage.goto('/scanner');
      const attendeeScanner = attendeePage.locator('[data-screen="SC-F07-01"]');
      await expect(attendeeScanner.locator('[role="alert"]')).toBeVisible();
    } finally {
      await attendeeContext.close();
    }
  });
});
