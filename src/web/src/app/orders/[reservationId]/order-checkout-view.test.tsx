// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import OrderCheckoutView from "./order-checkout-view";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

const holdingOrder = {
  id: "res_holding_01",
  attendeeId: "usr_attendee",
  ticketTypeId: "tt_locked",
  requestCode: "req-1",
  status: "HOLDING" as const,
  persistedStatus: "HOLDING" as const,
  priceVnd: 50_000,
  invoiceCode: "UEINV-20261214-ABCD1234",
  createdAt: "2026-12-14T10:00:00.000Z",
  expiresAt: "2026-12-14T10:15:00.000Z",
  serverNow: "2026-12-14T10:05:00.000Z",
  remainingSeconds: 600,
  canCheckout: true,
  isRefundReleased: false,
  hasAllocation: true,
  hasOpenPaymentException: false,
  event: {
    id: "evt_published_paid",
    title: "Published Paid Event",
    eventStart: "2026-12-20T10:00:00.000Z",
    eventEnd: "2026-12-20T12:00:00.000Z",
    location: "Demo Hall",
    clubName: "Club A",
  },
  ticketType: {
    id: "tt_locked",
    name: "Standard",
    priceVnd: 50_000,
    salesStart: "2026-12-10T10:00:00.000Z",
    salesEnd: "2026-12-19T10:00:00.000Z",
  },
  ticket: null,
};

it("TC-F05-04 & TC-F05-09: ignores browser return=success as settlement proof and prepares signed SePay VietQR checkout", async () => {
  const fetchMock = vi
    .fn()
    .mockResolvedValueOnce(Response.json(holdingOrder))
    .mockResolvedValueOnce(
      Response.json({
        reservation: holdingOrder,
        checkout: {
          provider: "SEPAY",
          mode: "MOCK",
          paymentMethod: "BANK_TRANSFER",
          currency: "VND",
          invoiceCode: holdingOrder.invoiceCode,
          amountVnd: 50_000,
          checkoutUrl: "http://localhost:3000/orders/res_holding_01?provider=sepay-mock",
          qrPayload: `VIETQR|SEPAY|MOCK|${holdingOrder.invoiceCode}|50000|VND`,
          bankTransferNote: holdingOrder.invoiceCode,
          signedFields: {
            order_invoice_number: holdingOrder.invoiceCode,
            order_amount: "50000",
            signature: "signed-hmac",
          },
          returnUrls: {
            success: "http://localhost:3000/orders/res_holding_01?return=success",
            cancel: "http://localhost:3000/orders/res_holding_01?return=cancel",
            error: "http://localhost:3000/orders/res_holding_01?return=error",
          },
          preparedAt: "2026-12-14T10:05:01.000Z",
        },
      }),
    );
  vi.stubGlobal("fetch", fetchMock);

  render(
    <OrderCheckoutView reservationId="res_holding_01" returnHint="success" />,
  );

  expect(await screen.findByText("Published Paid Event")).toBeTruthy();
  expect(screen.getByText("Đang giữ chỗ (chờ thanh toán)")).toBeTruthy();
  expect(
    screen.getByText(/Tham số trình duyệt không phải xác nhận thanh toán/),
  ).toBeTruthy();

  fireEvent.click(screen.getByRole("button", { name: "Mở thanh toán SePay VietQR" }));

  expect(
    await screen.findByText(/Hướng dẫn chuyển khoản SePay VietQR/),
  ).toBeTruthy();
  expect(
    screen.getByAltText(
      `Mã QR thanh toán SePay cho hóa đơn ${holdingOrder.invoiceCode}`,
    ),
  ).toBeTruthy();
});

it("TC-F05-03: renders issued QR ticket for a free reservation without checkout button", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValueOnce(
      Response.json({
        ...holdingOrder,
        id: "res_free_01",
        status: "ISSUED",
        persistedStatus: "ISSUED",
        priceVnd: 0,
        invoiceCode: null,
        expiresAt: null,
        remainingSeconds: 0,
        canCheckout: false,
        ticket: {
          id: "tkt_free_01",
          issuedAt: "2026-12-14T10:00:00.000Z",
          qrToken: "UE1.tkt_free_01.evt_published_free.sig123",
        },
      }),
    ),
  );

  render(<OrderCheckoutView reservationId="res_free_01" returnHint={null} />);

  expect(await screen.findByText("Vé QR đã phát hành")).toBeTruthy();
  expect(screen.getByAltText("Mã QR vé tkt_free_01")).toBeTruthy();
  expect(screen.queryByRole("button", { name: /Mở thanh toán SePay/ })).toBeNull();
});

it("TC-F05-11: shows forbidden alert when another attendee requests the order", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValueOnce(
      Response.json(
        { message: "Bạn không có quyền xem đơn đặt vé này." },
        { status: 403 },
      ),
    ),
  );

  render(<OrderCheckoutView reservationId="res_other" returnHint={null} />);

  expect(
    await screen.findByText("Không có quyền truy cập đơn đặt vé"),
  ).toBeTruthy();
  expect(
    screen.getByText("Bạn không có quyền xem đơn đặt vé này."),
  ).toBeTruthy();
});

it("BR-20 post-commit stall: shows pending reconciliation state instead of confirmed payment or upcoming QR ticket", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValueOnce(
      Response.json({
        ...holdingOrder,
        id: "res_pending_br20",
        status: "PENDING_COMMIT_EVIDENCE",
        persistedStatus: "CONFIRMED",
        remainingSeconds: 0,
        canCheckout: false,
        isPendingCommitEvidence: true,
        hasOpenPaymentException: true,
        hasAllocation: true,
        ticket: null,
      }),
    ),
  );

  render(
    <OrderCheckoutView reservationId="res_pending_br20" returnHint={null} />,
  );

  expect(
    await screen.findByText("Chờ đối soát thanh toán (BR-20)"),
  ).toBeTruthy();
  expect(
    screen.getByText(
      /chưa xác minh được mốc xác nhận trước hạn theo BR-20/i,
    ),
  ).toBeTruthy();
  expect(screen.queryByText("Đã xác nhận thanh toán")).toBeNull();
  expect(
    screen.queryByText(/Máy chủ đã xác nhận thanh toán hợp lệ/),
  ).toBeNull();
  expect(screen.queryByText(/Vé QR sẽ hiển thị/)).toBeNull();
});

it("BR-20 post-commit stall after External Refund: prioritizes refunded state over pending reconciliation", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValueOnce(
      Response.json({
        ...holdingOrder,
        id: "res_pending_br20_refunded",
        status: "CONFIRMED",
        persistedStatus: "CONFIRMED",
        remainingSeconds: 0,
        canCheckout: false,
        isRefundReleased: true,
        isPendingCommitEvidence: false,
        hasOpenPaymentException: false,
        hasAllocation: false,
        ticket: null,
      }),
    ),
  );

  render(
    <OrderCheckoutView
      reservationId="res_pending_br20_refunded"
      returnHint={null}
    />,
  );

  expect(
    await screen.findByText("Đã hoàn tiền ngoài hệ thống"),
  ).toBeTruthy();
  expect(
    screen.getByText(
      /Đơn đã được ghi nhận hoàn tiền ngoài hệ thống và đã giải phóng suất giữ vé/,
    ),
  ).toBeTruthy();
  expect(screen.queryByText("Chờ đối soát thanh toán (BR-20)")).toBeNull();
  expect(screen.queryByText("Đã xác nhận thanh toán")).toBeNull();
  expect(screen.queryByText(/Vé QR sẽ hiển thị/)).toBeNull();
});

it("LIVE mode hides non-EMVCo QrPreview and guides attendee to the SePay gateway form", async () => {
  const fetchMock = vi
    .fn()
    .mockResolvedValueOnce(Response.json(holdingOrder))
    .mockResolvedValueOnce(
      Response.json({
        reservation: holdingOrder,
        checkout: {
          provider: "SEPAY",
          mode: "LIVE",
          paymentMethod: "BANK_TRANSFER",
          currency: "VND",
          invoiceCode: holdingOrder.invoiceCode,
          amountVnd: 50_000,
          checkoutUrl: "https://pay-sandbox.sepay.vn/v1/checkout/init",
          qrPayload: null,
          bankTransferNote: holdingOrder.invoiceCode,
          signedFields: {
            merchant: "SP-LIVE-001",
            order_invoice_number: holdingOrder.invoiceCode,
            order_amount: "50000",
            signature: "signed-live-hmac",
          },
          returnUrls: {
            success: "http://localhost:3000/orders/res_holding_01?return=success",
            cancel: "http://localhost:3000/orders/res_holding_01?return=cancel",
            error: "http://localhost:3000/orders/res_holding_01?return=error",
          },
          preparedAt: "2026-12-14T10:05:01.000Z",
        },
      }),
    );
  vi.stubGlobal("fetch", fetchMock);

  render(<OrderCheckoutView reservationId="res_holding_01" returnHint={null} />);

  fireEvent.click(
    await screen.findByRole("button", { name: "Mở thanh toán SePay VietQR" }),
  );

  expect(
    await screen.findByRole("button", { name: "Chuyển tới cổng SePay" }),
  ).toBeTruthy();
  expect(
    screen.getByText(/chuyển tới cổng thanh toán SePay và quét mã VietQR chính thức/i),
  ).toBeTruthy();
  expect(
    screen.queryByAltText(
      `Mã QR thanh toán SePay cho hóa đơn ${holdingOrder.invoiceCode}`,
    ),
  ).toBeNull();
});

it("anchors countdown to elapsed deadline across tab focus and auto-refreshes once at 00:00", async () => {
  const baseNow = new Date("2026-12-14T10:14:50.000Z").getTime();
  let currentNow = baseNow;
  const nowSpy = vi.spyOn(Date, "now").mockImplementation(() => currentNow);
  const elapsedSpy = vi.spyOn(performance, "now").mockImplementation(() => currentNow - baseNow);

  const fetchMock = vi
    .fn()
    .mockResolvedValueOnce(
      Response.json({
        ...holdingOrder,
        remainingSeconds: 10,
      }),
    )
    .mockResolvedValueOnce(
      Response.json({
        ...holdingOrder,
        status: "EXPIRED",
        persistedStatus: "EXPIRED",
        remainingSeconds: 0,
        canCheckout: false,
      }),
    );
  vi.stubGlobal("fetch", fetchMock);

  render(<OrderCheckoutView reservationId="res_holding_01" returnHint={null} />);

  expect(await screen.findByText(/Còn lại 00:10/)).toBeTruthy();

  // Simulate attendee returning from banking app 12s later
  currentNow = baseNow + 12_000;
  fireEvent(window, new Event("focus"));

  expect(await screen.findByText("Đã hết hạn giữ chỗ")).toBeTruthy();
  expect(fetchMock).toHaveBeenCalledTimes(2);
  nowSpy.mockRestore();
  elapsedSpy.mockRestore();
});
